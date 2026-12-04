import { readFileSync } from "node:fs";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { createApp } from "./app.js";
import { CallSubmissionSchema } from "./audit/schemas.js";
import { AuditService } from "./audit/service.js";
import { Store } from "./audit/store.js";
import { configFromEnv } from "./config.js";
import { llmFromEnv } from "./llm/index.js";
import { agentFromEnv } from "./live/index.js";
import { attachLive } from "./live/ws.js";
import { BorrowerSchema } from "./types.js";

const port = Number(process.env.PORT ?? 3000);
const dbPath = process.env.DB_PATH ?? "data/app.db";
if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });

const store = new Store(dbPath);
const llm = llmFromEnv();
const svc = new AuditService(store, { llm, config: configFromEnv() }, Number(process.env.WORKERS ?? 4));
svc.resume();

// Always load test borrowers (needed by the live demo); load sample calls when SEED_SAMPLE=1.
const sampleDir = process.env.SAMPLE_DIR ?? "data/sample";
for (const b of z.array(BorrowerSchema).parse(JSON.parse(readFileSync(`${sampleDir}/borrowers.json`, "utf8")))) store.upsertBorrower(b);
if (process.env.SEED_SAMPLE === "1") {
  const calls = z.array(CallSubmissionSchema).parse(JSON.parse(readFileSync(`${sampleDir}/calls.json`, "utf8")));
  const r = svc.submit(calls);
  console.log(`sample: submitted ${calls.length} calls (${r.filter((x) => x.result === "accepted").length} new)`);
  void svc.queue.onIdle().then(() => {
    const s = store.summary() as Record<string, unknown>;
    console.log("sample audit done:", JSON.stringify(s));
    for (const row of store.listCalls({ limit: 20, offset: 0 }) as Record<string, unknown>[])
      console.log(`  ${String(row.call_id).padEnd(26)} ${String(row.outcome).padEnd(13)} risk ${row.risk_score}`);
  });
}

const agent = agentFromEnv(llm);
const server = createApp(svc).listen(port, () => {
  console.log(`listening on http://localhost:${port}  (LLM: ${llm.name}${llm.isMock ? ", offline mock" : ""}, agent: ${agent.name}, db: ${dbPath})`);
});
attachLive(server, { audit: svc, agent, draftTimeoutMs: configFromEnv().llmTimeoutMs });

for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => {
    server.close();
    store.close();
    process.exit(0);
  });
