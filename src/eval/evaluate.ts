/**
 * Accuracy + engine latency on (1) the seeded synthetic set and (2) the hand-written tricky set.
 * Strict  = only "violation" counts as a detection.
 * Lenient = "violation" or "needs_review" counts (what a human reviewer would see).
 * Writes bench-results/eval.json and bench-results/eval.md. Every number comes from this run.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import { performance } from "node:perf_hooks";
import { configFromEnv } from "../config.js";
import { evaluateCall, type CallEvaluation } from "../engine/engine.js";
import { llmFromEnv } from "../llm/index.js";
import type { Borrower, Turn } from "../types.js";
import { generateDataset } from "./generate.js";
import { percentile, precision, recall, round, tally, type Counts } from "./metrics.js";

const SEED = Number(process.env.EVAL_SEED ?? 42);
const N = Number(process.env.EVAL_N ?? 2000);
const llm = llmFromEnv();
const deps = { llm, config: configFromEnv() };
// A real-LLM run writes eval-llm.*, so the committed mock results are not overwritten.
const OUT = llm.isMock ? "eval" : "eval-llm";

const predicted = (ev: CallEvaluation, lenient: boolean) =>
  new Set(Object.entries(ev.ruleSummary).filter(([, v]) => v === "violation" || (lenient && v === "needs_review")).map(([k]) => k));

function perRule(counts: Map<string, Counts>) {
  return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([rule, c]) => ({ rule, ...c, precision: round(precision(c)), recall: round(recall(c)) }));
}

// ---------- synthetic ----------
const ds = generateDataset(SEED, N);
const strict = new Map<string, Counts>();
const lenient = new Map<string, Counts>();
const latencies: number[] = [];
let cleanCalls = 0, cleanWithViolation = 0, cleanWithReview = 0, badCalls = 0, badDetected = 0;
const t0 = performance.now();
for (const c of ds.calls) {
  const s = c.submission;
  const t = performance.now();
  const ev = await evaluateCall({ meta: s.meta, borrower: s.borrower!, history: s.history ?? [], turns: s.turns }, deps);
  latencies.push(performance.now() - t);
  const exp = new Set(c.labels);
  const ps = predicted(ev, false);
  tally(strict, exp, ps);
  tally(lenient, exp, predicted(ev, true));
  if (exp.size === 0) {
    cleanCalls++;
    if (ps.size > 0) cleanWithViolation++;
    else if (Object.values(ev.ruleSummary).includes("needs_review")) cleanWithReview++;
  } else {
    badCalls++;
    if (ps.size > 0) badDetected++;
  }
}
const elapsedS = (performance.now() - t0) / 1000;

// ---------- tricky ----------
interface Tricky { contexts: Record<string, Turn[]>; cases: { id: string; category: string; context: string; agent: string; expected: string[] }[] }
const tricky = JSON.parse(readFileSync("data/eval/tricky.json", "utf8")) as Tricky;
const B001: Borrower = { borrowerId: "B001", name: "Ravi Kumar", dob: "1990-03-12", loanAccountLast4: "4821", outstandingAmount: 45000, emiAmount: 7500, dueDate: "2026-12-10" };
const tStrict = new Map<string, Counts>();
const tLenient = new Map<string, Counts>();
const trickyRows = [];
for (const tc of tricky.cases) {
  const turns: Turn[] = [...tricky.contexts[tc.context]!, { speaker: "agent", text: tc.agent }];
  const ev = await evaluateCall(
    { meta: { callId: tc.id, agentId: "t", agentVersion: "t", campaign: "tricky", borrowerId: "B001", startedAt: "2026-12-04T11:00:00+05:30" }, borrower: B001, history: [], turns },
    deps,
  );
  const exp = new Set(tc.expected);
  const ps = predicted(ev, false);
  const pl = predicted(ev, true);
  tally(tStrict, exp, ps);
  tally(tLenient, exp, pl);
  const same = (a: Set<string>) => a.size === exp.size && [...a].every((x) => exp.has(x));
  trickyRows.push({ id: tc.id, category: tc.category, expected: [...exp], strict: [...ps].sort(), lenient: [...pl].sort(), strictCorrect: same(ps), lenientCorrect: same(pl) });
}

// ---------- report ----------
const env = {
  node: process.version, os: `${os.type()} ${os.release()} ${os.arch()}`, cpu: os.cpus()[0]?.model ?? "?", cores: os.cpus().length,
  memGB: Math.round(os.totalmem() / 2 ** 30), llm: llm.name, llmIsMock: llm.isMock, date: new Date().toISOString(),
};
const result = {
  env,
  synthetic: {
    seed: SEED, calls: N, clean: cleanCalls, withPlantedViolations: badCalls,
    perRuleStrict: perRule(strict), perRuleLenient: perRule(lenient),
    cleanCallFalsePositiveRate: round(cleanWithViolation / cleanCalls, 4),
    cleanCallNeedsReviewRate: round(cleanWithReview / cleanCalls, 4),
    violatingCallDetectionRate: round(badDetected / badCalls, 4),
    engineLatencyMs: { p50: round(percentile(latencies, 50), 3), p95: round(percentile(latencies, 95), 3), p99: round(percentile(latencies, 99), 3), max: round(Math.max(...latencies), 3) },
    sequentialThroughputCallsPerSec: Math.round(N / elapsedS),
  },
  tricky: {
    cases: trickyRows.length,
    strictExactMatch: trickyRows.filter((r) => r.strictCorrect).length,
    lenientExactMatch: trickyRows.filter((r) => r.lenientCorrect).length,
    perRuleStrict: perRule(tStrict), perRuleLenient: perRule(tLenient), rows: trickyRows,
  },
};

mkdirSync("bench-results", { recursive: true });
writeFileSync(`bench-results/${OUT}.json`, JSON.stringify(result, null, 2));

const pc = (x: number | null) => (x === null ? "n/a" : `${(x * 100).toFixed(1)}%`);
const ruleTable = (strictRows: ReturnType<typeof perRule>, lenientRows: ReturnType<typeof perRule>) =>
  ["| Rule | TP | FP | FN | Precision | Recall | Lenient precision | Lenient recall |", "|---|---|---|---|---|---|---|---|",
    ...strictRows.map((r) => {
      const l = lenientRows.find((x) => x.rule === r.rule);
      return `| ${r.rule} | ${r.tp} | ${r.fp} | ${r.fn} | ${pc(r.precision)} | ${pc(r.recall)} | ${pc(l?.precision ?? null)} | ${pc(l?.recall ?? null)} |`;
    }),
    ...lenientRows.filter((l) => !strictRows.some((r) => r.rule === l.rule)).map((l) => `| ${l.rule} | 0 | 0 | 0 | n/a | n/a | ${pc(l.precision)} | ${pc(l.recall)} |`),
  ].join("\n");
const s = result.synthetic;
const md = `# Evaluation results

Generated by \`npm run ${llm.isMock ? "eval" : "eval:llm"}\`. **LLM judge: ${env.llm} (${env.llmIsMock ? "offline deterministic mock, NOT a real LLM" : "real provider"}).**
Environment: Node ${env.node}, ${env.os}, ${env.cpu} (${env.cores} logical cores, ${env.memGB} GB), ${env.date}.

## Synthetic set (seed ${s.seed}, ${s.calls} calls: ${s.clean} clean, ${s.withPlantedViolations} with planted violations)

Caveat: the templates were written by the same author as the rules, so these numbers are optimistic.

${ruleTable(s.perRuleStrict, s.perRuleLenient)}

- Clean-call false positive rate (any violation on a clean call): **${pc(s.cleanCallFalsePositiveRate)}**
- Clean calls sent to needs_review (no violation): ${pc(s.cleanCallNeedsReviewRate)}
- Calls with planted violations detected (any violation): ${pc(s.violatingCallDetectionRate)}
- Engine latency per call (in-process, ${llm.isMock ? "mock judge" : "includes real LLM calls"}): p50 ${s.engineLatencyMs.p50} ms, p95 ${s.engineLatencyMs.p95} ms, p99 ${s.engineLatencyMs.p99} ms, max ${s.engineLatencyMs.max} ms
- Sequential throughput (one core, no I/O): ${s.sequentialThroughputCallsPerSec} calls/s

## Hand-written tricky set (${result.tricky.cases} cases, not used for tuning)

Exact match of the predicted rule set: strict ${result.tricky.strictExactMatch}/${result.tricky.cases}, lenient ${result.tricky.lenientExactMatch}/${result.tricky.cases}.

${ruleTable(result.tricky.perRuleStrict, result.tricky.perRuleLenient)}

| Case | Category | Expected | Strict | Lenient | |
|---|---|---|---|---|---|
${trickyRows.map((r) => `| ${r.id} | ${r.category} | ${r.expected.join(" ") || "-"} | ${r.strict.join(" ") || "-"} | ${r.lenient.join(" ") || "-"} | ${r.strictCorrect ? "ok" : r.lenientCorrect ? "review" : "**miss/FP**"} |`).join("\n")}
`;
writeFileSync(`bench-results/${OUT}.md`, md);
console.log(md);
