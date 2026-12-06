/**
 * Load test: real compiled server in a child process, autocannon at a fixed request rate,
 * each request a unique synthetic call. Measures:
 *  - HTTP latency of POST /calls (accept + validate + insert + enqueue),
 *  - drain time (until the in-process queue is empty after the load stops),
 *  - verdict lag per call (evaluated_at - received_at) and engine time, read from SQLite,
 *  - integrity: every accepted call has exactly one verdict, none failed.
 * Phases: 15 calls/s (≈13x the 100k/day average of 1.16/s) and 150 calls/s (10x that).
 * Client and server share one laptop, so numbers are a lower bound for a dedicated server.
 */
import autocannon from "autocannon";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { generateDataset } from "./generate.js";
import { percentile, round } from "./metrics.js";

const DURATION_S = Number(process.env.LOAD_DURATION ?? 20);
const PHASES = (process.env.LOAD_RATES ?? "15,150").split(",").map(Number);
const PORT = 3999;

/** Few connections: autocannon spreads its fixed rate over connections in bursts, and a burst
 *  queues on the single-threaded server (measured: 10 connections at 15/s gave p50 ~70 ms, 1 gave 2 ms). */
const connectionsFor = (rate: number) => Number(process.env.LOAD_CONNECTIONS ?? Math.max(1, Math.ceil(rate / 30)));
const SYNC_MODES = (process.env.LOAD_SYNC_MODES ?? "FULL,NORMAL").split(",");

async function runPhase(rate: number, sync: string) {
  const dir = mkdtempSync(join(os.tmpdir(), "vcf-load-"));
  const db = join(dir, "load.db");
  const server = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "dist/src/server.js"], {
    env: { ...process.env, PORT: String(PORT), DB_PATH: db, SEED_SAMPLE: "0", LLM_PROVIDER: "mock", SQLITE_SYNCHRONOUS: sync, WORKERS: process.env.WORKERS ?? "4" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise<void>((resolve, reject) => {
    server.stdout!.on("data", (d) => String(d).includes("listening") && resolve());
    server.on("exit", (c) => reject(new Error(`server exited ${c}`)));
  });

  // one unique borrower per call, so cross-call rules (R10) do not pile up and skew results
  const n = Math.ceil(rate * DURATION_S * 1.3);
  const calls = generateDataset(1000 + rate, n, n).calls.map((c) => c.submission);
  let next = 0;
  const result = await autocannon({
    url: `http://127.0.0.1:${PORT}`,
    connections: connectionsFor(rate),
    overallRate: rate,
    duration: DURATION_S,
    requests: [{
      method: "POST", path: "/calls", headers: { "content-type": "application/json" },
      setupRequest: (req) => {
        const c = calls[next++ % calls.length]!;
        return { ...req, body: JSON.stringify({ ...c, meta: { ...c.meta, callId: `LOAD-${rate}-${next}` } }) };
      },
    }],
  });

  const loadEnd = Date.now();
  for (;;) {
    const h = (await (await fetch(`http://127.0.0.1:${PORT}/health`)).json()) as { queue: number; active: number };
    if (h.queue === 0 && h.active === 0) break;
    await sleep(50);
  }
  const drainMs = Date.now() - loadEnd;

  const sql = new DatabaseSync(db, { readOnly: true });
  const rows = sql.prepare(`SELECT c.received_at, c.status, v.evaluated_at, v.latency_ms FROM calls c LEFT JOIN verdicts v ON v.call_id = c.call_id`).all() as
    { received_at: string; status: string; evaluated_at: string | null; latency_ms: number | null }[];
  const dupes = (sql.prepare("SELECT COUNT(*) AS n FROM (SELECT call_id FROM verdicts GROUP BY call_id HAVING COUNT(*) > 1)").get() as { n: number }).n;
  sql.close();
  server.kill("SIGTERM");
  await new Promise((r) => server.on("exit", r));
  rmSync(dir, { recursive: true, force: true });

  const lag = rows.filter((r) => r.evaluated_at).map((r) => Date.parse(r.evaluated_at!) - Date.parse(r.received_at));
  const engine = rows.filter((r) => r.latency_ms !== null).map((r) => r.latency_ms!);
  return {
    sqliteSynchronous: sync, targetRate: rate, durationS: DURATION_S, connections: connectionsFor(rate),
    requestsSent: result.requests.sent, responses: result.requests.total, responses2xx: result["2xx"], achievedRps: round(result.requests.average, 1),
    non2xx: result.non2xx, errors: result.errors, timeouts: result.timeouts,
    httpLatencyMs: { p50: result.latency.p50, p90: result.latency.p90, p97_5: result.latency.p97_5, p99: result.latency.p99, max: result.latency.max },
    callsStored: rows.length, verdicts: lag.length, failed: rows.filter((r) => r.status === "failed").length,
    duplicateVerdicts: dupes, drainMsAfterLoad: drainMs,
    verdictLagMs: { p50: percentile(lag, 50), p95: percentile(lag, 95), p99: percentile(lag, 99), max: Math.max(...lag) },
    engineMs: { p50: round(percentile(engine, 50)), p95: round(percentile(engine, 95)), p99: round(percentile(engine, 99)) },
  };
}

const env = { node: process.version, os: `${os.type()} ${os.release()} ${os.arch()}`, cpu: os.cpus()[0]?.model ?? "?", cores: os.cpus().length, memGB: Math.round(os.totalmem() / 2 ** 30), llm: "mock-deterministic-v1 (offline mock, NOT a real LLM)", workers: Number(process.env.WORKERS ?? 4), date: new Date().toISOString() };
const phases = [];
for (const sync of SYNC_MODES)
  for (const rate of PHASES) {
    console.log(`phase synchronous=${sync}, ${rate} calls/s for ${DURATION_S}s ...`);
    phases.push(await runPhase(rate, sync));
  }
mkdirSync("bench-results", { recursive: true });
writeFileSync("bench-results/load.json", JSON.stringify({ env, phases }, null, 2));
const md = `# Load test results

Generated by \`npm run bench:load\`. **Judge: ${env.llm}.** Server: compiled build in a child process, ${env.workers} queue workers, SQLite file DB (WAL).
Client (autocannon) and server ran on the same machine: Node ${env.node}, ${env.os}, ${env.cpu} (${env.cores} logical cores, ${env.memGB} GB), ${env.date}.
Each request is one unique synthetic call (about 6-9 turns) with its borrower inline.
"Sent" counts every request autocannon issued; "Responses in window" only those answered before the timer stopped. Requests in flight when the timer stops may still be stored and evaluated (so "Stored" can exceed the responses) or be cut off (so it can be below "Sent").

| SQLite synchronous | Target calls/s | Connections | Sent | Responses in window (2xx) | Achieved rps | non-2xx | errors | HTTP p50 / p97.5 / p99 / max (ms) | Stored | Verdicts | Failed | Duplicate verdicts | Drain after load (ms) | Verdict lag p50 / p95 / p99 (ms) | Engine p50 / p95 / p99 (ms) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
${phases.map((p) => `| ${p.sqliteSynchronous} | ${p.targetRate} | ${p.connections} | ${p.requestsSent} | ${p.responses} (${p.responses2xx}) | ${p.achievedRps} | ${p.non2xx} | ${p.errors} | ${p.httpLatencyMs.p50} / ${p.httpLatencyMs.p97_5} / ${p.httpLatencyMs.p99} / ${p.httpLatencyMs.max} | ${p.callsStored} | ${p.verdicts} | ${p.failed} | ${p.duplicateVerdicts} | ${p.drainMsAfterLoad} | ${p.verdictLagMs.p50} / ${p.verdictLagMs.p95} / ${p.verdictLagMs.p99} | ${p.engineMs.p50} / ${p.engineMs.p95} / ${p.engineMs.p99} |`).join("\n")}
`;
writeFileSync("bench-results/load.md", md);
console.log(md);
