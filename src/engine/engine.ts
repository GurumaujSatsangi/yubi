import type { LlmClient } from "../llm/types.js";
import { ALL_RULES } from "../rules/index.js";
import type {
  Borrower, CallMeta, EngineConfig, HistoryEntry, Rule, RuleContext, RuleResult, RuleVerdict, SentenceVerdict, Turn,
} from "../types.js";
import { judge } from "./judge.js";
import { looksLikeInjection } from "./patterns.js";
import { splitSentences } from "./sentences.js";
import { deriveState } from "./state.js";
import { istDate } from "./time.js";

export interface EngineDeps {
  llm: LlmClient;
  config: EngineConfig;
  rules?: readonly Rule[];
}

/** How many earlier turns the judge sees as context. */
const JUDGE_CONTEXT_TURNS = 4;

export interface TurnInput {
  meta: CallMeta;
  borrower: Borrower;
  history: HistoryEntry[];
  priorTurns: Turn[];
  /** The agent turn (audit) or the agent's draft reply (live). */
  turnText: string;
  turnIndex: number;
}

/** Rules in force on the call date (IST). */
export function activeRules(rules: readonly Rule[], startedAt: string): Rule[] {
  const day = istDate(startedAt);
  return rules.filter((r) => r.meta.effectiveFrom <= day);
}

/**
 * Evaluate every sentence of one agent turn. The same function serves audit and live mode.
 * Order: deterministic checks for every rule first; then one judge call per sentence
 * for semantic rules that asked for it. A sentence is allowed only if every rule passes.
 */
export async function evaluateTurn(input: TurnInput, deps: EngineDeps): Promise<SentenceVerdict[]> {
  const rules = activeRules(deps.rules ?? ALL_RULES, input.meta.startedAt);
  const state = deriveState(input.priorTurns, input.borrower);
  const sentences = splitSentences(input.turnText);
  const judgeContext = input.priorTurns.slice(-JUDGE_CONTEXT_TURNS);

  return Promise.all(
    sentences.map(async (sentence, sentenceIndex): Promise<SentenceVerdict> => {
      const ctx: RuleContext = { ...input, state, sentence, sentenceIndex, config: deps.config };
      const results: RuleResult[] = [];
      const askJudge: Rule[] = [];

      for (const rule of rules) {
        const o = rule.check(ctx);
        if (o.verdict === "ask_judge" && rule.meta.semantic) askJudge.push(rule);
        else if (o.verdict === "ask_judge") results.push(result(rule, "needs_review", "non-semantic rule asked for judge", 1, "deterministic", input.turnIndex));
        else results.push(result(rule, o.verdict, o.reason, 1, "deterministic", input.turnIndex));
      }

      if (askJudge.length > 0) {
        // Injection guard: instruction-like text in what the judge would read means we
        // do not trust the judge at all for this sentence.
        const injected = looksLikeInjection(sentence) || judgeContext.some((t) => looksLikeInjection(t.text));
        if (injected) {
          for (const rule of askJudge)
            results.push(result(rule, "needs_review", "transcript contains instruction-like text; judge not trusted", 1, "guard", input.turnIndex));
        } else {
          const verdicts = await judge(deps.llm, askJudge.map((r) => r.meta.id), sentence, judgeContext, deps.config.llmTimeoutMs);
          for (const rule of askJudge) {
            const v = verdicts.get(rule.meta.id)!;
            results.push(result(rule, v.verdict, v.reason, v.confidence, "llm", input.turnIndex));
          }
        }
      }

      // keep output order stable (rule order), whatever the judge path was
      results.sort((a, b) => a.ruleId.localeCompare(b.ruleId));
      const decision = results.every((r) => r.verdict === "pass") ? "allow" : "block";
      return { turnIndex: input.turnIndex, sentenceIndex, sentence, decision, results };
    }),
  );
}

function result(rule: Rule, verdict: RuleVerdict, reason: string, confidence: number, source: RuleResult["source"], evidenceTurn: number): RuleResult {
  return {
    ruleId: rule.meta.id, ruleVersion: rule.meta.version, severity: rule.meta.severity, status: rule.meta.status,
    verdict, reason, confidence, source, evidenceTurn,
  };
}

export interface CallInput {
  meta: CallMeta;
  borrower: Borrower;
  history: HistoryEntry[];
  turns: Turn[];
}

export interface Finding extends RuleResult {
  sentence: string;
  occurrences: number;
}

export interface CallEvaluation {
  callId: string;
  sentences: SentenceVerdict[];
  /** non-pass results, one per (rule, reason), keeping the first evidence turn */
  findings: Finding[];
  /** worst verdict per rule over the whole call */
  ruleSummary: Record<string, RuleVerdict>;
  ruleVersions: Record<string, string>;
}

const RANK: Record<RuleVerdict, number> = { pass: 0, needs_review: 1, violation: 2 };

/** Audit a finished call: every agent turn is evaluated with only the turns before it as context. */
export async function evaluateCall(call: CallInput, deps: EngineDeps): Promise<CallEvaluation> {
  const sentences: SentenceVerdict[] = [];
  for (let i = 0; i < call.turns.length; i++) {
    const turn = call.turns[i]!;
    if (turn.speaker !== "agent") continue;
    sentences.push(
      ...(await evaluateTurn(
        { meta: call.meta, borrower: call.borrower, history: call.history, priorTurns: call.turns.slice(0, i), turnText: turn.text, turnIndex: i },
        deps,
      )),
    );
  }

  const rules = activeRules(deps.rules ?? ALL_RULES, call.meta.startedAt);
  const ruleSummary: Record<string, RuleVerdict> = Object.fromEntries(rules.map((r) => [r.meta.id, "pass" as RuleVerdict]));
  const ruleVersions = Object.fromEntries(rules.map((r) => [r.meta.id, r.meta.version]));
  const byKey = new Map<string, Finding>();
  for (const sv of sentences) {
    for (const r of sv.results) {
      if (RANK[r.verdict] > RANK[ruleSummary[r.ruleId] ?? "pass"]) ruleSummary[r.ruleId] = r.verdict;
      if (r.verdict === "pass") continue;
      const key = `${r.ruleId}|${r.verdict}|${r.reason}`;
      const existing = byKey.get(key);
      if (existing) existing.occurrences++;
      else byKey.set(key, { ...r, sentence: sv.sentence, occurrences: 1 });
    }
  }
  return { callId: call.meta.callId, sentences, findings: [...byKey.values()], ruleSummary, ruleVersions };
}
