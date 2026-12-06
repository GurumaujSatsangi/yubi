import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { CallEvaluation } from "../engine/engine.js";
import type { Borrower } from "../types.js";
import type { CallSubmission, ReviewInput } from "./schemas.js";

export type CallStatus = "queued" | "done" | "failed";
export type Outcome = "pass" | "violation" | "needs_review";

/** Stable JSON (sorted keys) so the same content always hashes the same. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
export const contentHash = (v: unknown) => createHash("sha256").update(canonicalJson(v)).digest("hex");

export interface CallRow {
  call_id: string; content_hash: string; payload: string; status: CallStatus; error: string | null;
  agent_id: string; agent_version: string; campaign: string; borrower_id: string; started_at: string; received_at: string;
}
export interface VerdictRow {
  call_id: string; outcome: Outcome; risk_score: number; evaluation: string; rule_versions: string; llm: string; evaluated_at: string; latency_ms: number;
}

export type InsertResult = "accepted" | "duplicate" | "conflict";

/**
 * SQLite through Node's built-in node:sqlite (synchronous, no native build).
 * Every write that must be atomic runs inside one transaction.
 */
export class Store {
  readonly db: DatabaseSync;

  /**
   * synchronous: FULL (SQLite default) fsyncs every commit; NORMAL in WAL mode survives an
   * app crash but can lose the last commits on power loss. Measured in bench-results/.
   */
  constructor(path = ":memory:", synchronous: "FULL" | "NORMAL" = (process.env.SQLITE_SYNCHRONOUS === "NORMAL" ? "NORMAL" : "FULL")) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA synchronous = ${synchronous};`);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS borrowers (borrower_id TEXT PRIMARY KEY, record TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS calls (
        call_id TEXT PRIMARY KEY, content_hash TEXT NOT NULL, payload TEXT NOT NULL,
        status TEXT NOT NULL, error TEXT,
        agent_id TEXT NOT NULL, agent_version TEXT NOT NULL, campaign TEXT NOT NULL,
        borrower_id TEXT NOT NULL, started_at TEXT NOT NULL, received_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS calls_borrower ON calls(borrower_id, started_at);
      CREATE INDEX IF NOT EXISTS calls_status ON calls(status);
      CREATE TABLE IF NOT EXISTS verdicts (
        call_id TEXT PRIMARY KEY REFERENCES calls(call_id),
        outcome TEXT NOT NULL, risk_score INTEGER NOT NULL, evaluation TEXT NOT NULL,
        rule_versions TEXT NOT NULL, llm TEXT NOT NULL, evaluated_at TEXT NOT NULL, latency_ms REAL NOT NULL);
      CREATE TABLE IF NOT EXISTS reviews (
        id INTEGER PRIMARY KEY AUTOINCREMENT, call_id TEXT NOT NULL REFERENCES calls(call_id),
        rule_id TEXT, decision TEXT NOT NULL, reviewer TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL);
    `);
  }

  close() { this.db.close(); }

  tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const r = fn();
      this.db.exec("COMMIT");
      return r;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  upsertBorrower(b: Borrower) {
    this.db.prepare("INSERT INTO borrowers (borrower_id, record) VALUES (?, ?) ON CONFLICT(borrower_id) DO UPDATE SET record = excluded.record")
      .run(b.borrowerId, JSON.stringify(b));
  }

  listBorrowers(): Borrower[] {
    return (this.db.prepare("SELECT record FROM borrowers ORDER BY borrower_id").all() as { record: string }[]).map((r) => JSON.parse(r.record) as Borrower);
  }

  getBorrower(id: string): Borrower | undefined {
    const row = this.db.prepare("SELECT record FROM borrowers WHERE borrower_id = ?").get(id) as { record: string } | undefined;
    return row ? (JSON.parse(row.record) as Borrower) : undefined;
  }

  /**
   * Idempotent on callId: INSERT ... ON CONFLICT DO NOTHING, then compare hashes.
   * Same callId + same content -> "duplicate" (nothing changes). Different content -> "conflict".
   */
  insertCall(sub: CallSubmission, now = new Date().toISOString()): InsertResult {
    const hash = contentHash(sub);
    const m = sub.meta;
    const res = this.db.prepare(
      `INSERT INTO calls (call_id, content_hash, payload, status, agent_id, agent_version, campaign, borrower_id, started_at, received_at)
       VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?) ON CONFLICT(call_id) DO NOTHING`,
    ).run(m.callId, hash, JSON.stringify(sub), m.agentId, m.agentVersion, m.campaign, m.borrowerId, m.startedAt, now);
    if (res.changes === 1) return "accepted";
    const existing = this.db.prepare("SELECT content_hash FROM calls WHERE call_id = ?").get(m.callId) as { content_hash: string };
    return existing.content_hash === hash ? "duplicate" : "conflict";
  }

  getCall(id: string): CallRow | undefined {
    return this.db.prepare("SELECT * FROM calls WHERE call_id = ?").get(id) as CallRow | undefined;
  }

  queuedCallIds(): string[] {
    return (this.db.prepare("SELECT call_id FROM calls WHERE status = 'queued' ORDER BY received_at, call_id").all() as { call_id: string }[]).map((r) => r.call_id);
  }

  /** Earlier calls to the same borrower (by start time), for cross-call rules. */
  earlierCalls(borrowerId: string, beforeIso: string, callId: string): CallSubmission[] {
    const rows = this.db.prepare("SELECT payload, started_at FROM calls WHERE borrower_id = ? AND call_id != ?").all(borrowerId, callId) as { payload: string; started_at: string }[];
    return rows.filter((r) => Date.parse(r.started_at) < Date.parse(beforeIso)).map((r) => JSON.parse(r.payload) as CallSubmission);
  }

  /** Verdict write and status change in one transaction; INSERT OR REPLACE keeps exactly one verdict per call. */
  saveVerdict(callId: string, ev: CallEvaluation, outcome: Outcome, risk: number, llm: string, latencyMs: number) {
    this.tx(() => {
      this.db.prepare(
        `INSERT OR REPLACE INTO verdicts (call_id, outcome, risk_score, evaluation, rule_versions, llm, evaluated_at, latency_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(callId, outcome, risk, JSON.stringify(ev), JSON.stringify(ev.ruleVersions), llm, new Date().toISOString(), latencyMs);
      this.db.prepare("UPDATE calls SET status = 'done', error = NULL WHERE call_id = ?").run(callId);
    });
  }

  markFailed(callId: string, error: string) {
    this.db.prepare("UPDATE calls SET status = 'failed', error = ? WHERE call_id = ?").run(error.slice(0, 500), callId);
  }

  getVerdict(id: string): VerdictRow | undefined {
    return this.db.prepare("SELECT * FROM verdicts WHERE call_id = ?").get(id) as VerdictRow | undefined;
  }

  listCalls(f: { agentVersion?: string; campaign?: string; outcome?: string; status?: string; minRisk?: number; limit: number; offset: number }) {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (f.agentVersion) { where.push("c.agent_version = ?"); args.push(f.agentVersion); }
    if (f.campaign) { where.push("c.campaign = ?"); args.push(f.campaign); }
    if (f.outcome) { where.push("v.outcome = ?"); args.push(f.outcome); }
    if (f.status) { where.push("c.status = ?"); args.push(f.status); }
    if (f.minRisk !== undefined) { where.push("v.risk_score >= ?"); args.push(f.minRisk); }
    const sql = `SELECT c.call_id, c.agent_id, c.agent_version, c.campaign, c.borrower_id, c.started_at, c.status,
                        v.outcome, v.risk_score, v.latency_ms
                 FROM calls c LEFT JOIN verdicts v ON v.call_id = c.call_id
                 ${where.length ? "WHERE " + where.join(" AND ") : ""}
                 ORDER BY v.risk_score DESC, c.started_at DESC, c.call_id LIMIT ? OFFSET ?`;
    return this.db.prepare(sql).all(...args, f.limit, f.offset);
  }

  addReview(callId: string, r: ReviewInput) {
    this.db.prepare("INSERT INTO reviews (call_id, rule_id, decision, reviewer, note, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(callId, r.ruleId ?? null, r.decision, r.reviewer, r.note ?? null, new Date().toISOString());
  }

  reviewsFor(callId: string) {
    return this.db.prepare("SELECT * FROM reviews WHERE call_id = ? ORDER BY id").all(callId);
  }

  /** Counts of evaluated calls and violating calls per group, for Wilson intervals. */
  groupCounts(column: "agent_version" | "campaign") {
    return this.db.prepare(
      `SELECT c.${column} AS grp, COUNT(*) AS n,
              SUM(CASE WHEN v.outcome = 'violation' THEN 1 ELSE 0 END) AS violations,
              SUM(CASE WHEN v.outcome = 'needs_review' THEN 1 ELSE 0 END) AS needs_review
       FROM calls c JOIN verdicts v ON v.call_id = c.call_id GROUP BY c.${column} ORDER BY grp`,
    ).all() as { grp: string; n: number; violations: number; needs_review: number }[];
  }

  summary() {
    return this.db.prepare(
      `SELECT COUNT(*) AS calls,
              SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) AS queued,
              SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
              (SELECT COUNT(*) FROM verdicts) AS evaluated,
              (SELECT COUNT(*) FROM verdicts WHERE outcome = 'violation') AS violations,
              (SELECT COUNT(*) FROM verdicts WHERE outcome = 'needs_review') AS needs_review,
              (SELECT COUNT(*) FROM verdicts WHERE outcome = 'pass') AS passed,
              (SELECT ROUND(AVG(risk_score), 1) FROM verdicts) AS avg_risk
       FROM calls`,
    ).get();
  }

  /** Passed calls with no review yet, for miss-rate sampling. */
  unreviewedPassedCallIds(): string[] {
    return (this.db.prepare(
      `SELECT v.call_id FROM verdicts v WHERE v.outcome = 'pass'
       AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.call_id = v.call_id) ORDER BY v.call_id`,
    ).all() as { call_id: string }[]).map((r) => r.call_id);
  }

  /** Reviews on passed calls: how many were really clean vs missed. */
  missCounts() {
    return this.db.prepare(
      `SELECT SUM(CASE WHEN x.missed > 0 THEN 1 ELSE 0 END) AS missed, COUNT(*) AS reviewed FROM (
         SELECT r.call_id, SUM(CASE WHEN r.decision = 'missed' THEN 1 ELSE 0 END) AS missed
         FROM reviews r JOIN verdicts v ON v.call_id = r.call_id
         WHERE v.outcome = 'pass' AND r.decision IN ('missed', 'clean') GROUP BY r.call_id) x`,
    ).get() as { missed: number | null; reviewed: number };
  }

  /** Reviewer agreement with flags: confirmed vs rejected (estimates precision). */
  flagReviewCounts() {
    return this.db.prepare(
      `SELECT SUM(CASE WHEN decision = 'confirm' THEN 1 ELSE 0 END) AS confirmed,
              SUM(CASE WHEN decision = 'reject' THEN 1 ELSE 0 END) AS rejected
       FROM reviews WHERE decision IN ('confirm', 'reject')`,
    ).get() as { confirmed: number | null; rejected: number | null };
  }
}
