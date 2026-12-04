/**
 * Phase 1 end-to-end run: audit the sample transcripts with the rule engine and the
 * offline mock LLM, and print one line per finding. (Phase 2 replaces this with the API.)
 */
import { readFileSync } from "node:fs";
import { z } from "zod";
import { configFromEnv } from "../config.js";
import { evaluateCall } from "../engine/engine.js";
import { llmFromEnv } from "../llm/index.js";
import { BorrowerSchema, CallMetaSchema, HistoryEntrySchema, TurnSchema } from "../types.js";

const SampleCallSchema = z.object({ meta: CallMetaSchema, turns: z.array(TurnSchema), history: z.array(HistoryEntrySchema).default([]) });

const dir = process.argv[2] ?? "data/sample";
const borrowers = z.array(BorrowerSchema).parse(JSON.parse(readFileSync(`${dir}/borrowers.json`, "utf8")));
const calls = z.array(SampleCallSchema).parse(JSON.parse(readFileSync(`${dir}/calls.json`, "utf8")));
const llm = llmFromEnv();
const deps = { llm, config: configFromEnv() };

console.log(`LLM: ${llm.name} (${llm.isMock ? "offline mock" : "real provider"})\n`);
for (const c of calls) {
  const borrower = borrowers.find((b) => b.borrowerId === c.meta.borrowerId);
  if (!borrower) throw new Error(`unknown borrower ${c.meta.borrowerId}`);
  const ev = await evaluateCall({ meta: c.meta, borrower, history: c.history, turns: c.turns }, deps);
  console.log(`${c.meta.callId}: ${ev.findings.length === 0 ? "PASS" : `${ev.findings.length} finding(s)`}`);
  for (const f of ev.findings)
    console.log(`   ${f.ruleId}@${f.ruleVersion} ${f.verdict.padEnd(12)} ${f.severity.padEnd(8)} turn ${f.evidenceTurn} [${f.source}] ${f.reason}`);
}
