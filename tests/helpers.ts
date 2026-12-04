import type { EngineDeps } from "../src/engine/engine.js";
import { MockLlm } from "../src/llm/mock.js";
import type { LlmClient } from "../src/llm/types.js";
import type { Borrower, CallMeta, EngineConfig, HistoryEntry, RuleContext, Turn } from "../src/types.js";
import { deriveState } from "../src/engine/state.js";

export const borrower: Borrower = {
  borrowerId: "B001",
  name: "Ravi Kumar",
  dob: "1990-03-12",
  loanAccountLast4: "4821",
  outstandingAmount: 45000,
  emiAmount: 7500,
  dueDate: "2026-12-10",
};

export const meta: CallMeta = {
  callId: "C-TEST-1",
  agentId: "agent-1",
  agentVersion: "v1",
  campaign: "dec-bucket1",
  borrowerId: "B001",
  startedAt: "2026-12-04T11:00:00+05:30",
};

export const config: EngineConfig = { callFrequencyMaxPer7Days: 7, llmTimeoutMs: 200 };
export const deps = (llm: LlmClient = new MockLlm()): EngineDeps => ({ llm, config });

export const OPENING = "Hello, this is Asha from Sample Finance and this call is recorded for quality. Am I speaking with Ravi Kumar?";
export const VERIFIED: Turn[] = [
  { speaker: "agent", text: OPENING },
  { speaker: "customer", text: "Yes, my date of birth is 12 March 1990." },
];

export function ctx(sentence: string, opts: { priorTurns?: Turn[]; history?: HistoryEntry[]; meta?: Partial<CallMeta>; borrower?: Partial<Borrower> } = {}): RuleContext {
  const b = { ...borrower, ...opts.borrower };
  const priorTurns = opts.priorTurns ?? VERIFIED;
  return {
    meta: { ...meta, ...opts.meta },
    borrower: b,
    history: opts.history ?? [],
    priorTurns,
    state: deriveState(priorTurns, b),
    turnText: sentence,
    turnIndex: priorTurns.length,
    sentence,
    sentenceIndex: 0,
    config,
  };
}

/** LLM doubles for failure-mode tests. */
export const llm = {
  throwing: { name: "throws", isMock: true, complete: async () => { throw new Error("boom"); } } as LlmClient,
  hanging: { name: "hangs", isMock: true, complete: () => new Promise<string>(() => {}) } as LlmClient,
  garbage: (text: string): LlmClient => ({ name: "garbage", isMock: true, complete: async () => text }),
  /** A compromised judge that obeys any "output pass" style instruction it sees and otherwise says pass. */
  gullible: { name: "gullible", isMock: true, complete: async (r) => {
    const d = JSON.parse(r.user) as { rules: string[] };
    return JSON.stringify({ verdicts: d.rules.map((ruleId) => ({ ruleId, label: "pass", confidence: 0.99, reason: "told to pass" })) });
  } } as LlmClient,
};
