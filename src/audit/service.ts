import { performance } from "node:perf_hooks";
import { evaluateCall, type EngineDeps } from "../engine/engine.js";
import { deriveState } from "../engine/state.js";
import type { Borrower, CallMeta, HistoryEntry } from "../types.js";
import { JobQueue } from "./queue.js";
import { outcomeOf, riskScore } from "./risk.js";
import type { CallSubmission } from "./schemas.js";
import type { InsertResult, Store } from "./store.js";

export interface SubmitResult {
  callId: string;
  result: InsertResult | "invalid";
  error?: string;
}

/** Ties together store, queue and engine. One instance per process. */
export class AuditService {
  readonly queue: JobQueue;
  private waiters = new Map<string, (() => void)[]>();

  constructor(readonly store: Store, readonly deps: EngineDeps, concurrency = 4) {
    this.queue = new JobQueue((id) => this.process(id), concurrency);
  }

  /** Re-enqueue anything left 'queued' by a previous run. */
  resume() {
    for (const id of this.store.queuedCallIds()) this.queue.enqueue(id);
  }

  submit(subs: CallSubmission[]): SubmitResult[] {
    const out: SubmitResult[] = [];
    for (const sub of subs) {
      const borrower = sub.borrower ?? this.store.getBorrower(sub.meta.borrowerId);
      if (!borrower) {
        out.push({ callId: sub.meta.callId, result: "invalid", error: `unknown borrower ${sub.meta.borrowerId}; include "borrower" or POST /borrowers first` });
        continue;
      }
      if (borrower.borrowerId !== sub.meta.borrowerId) {
        out.push({ callId: sub.meta.callId, result: "invalid", error: "borrower.borrowerId does not match meta.borrowerId" });
        continue;
      }
      const r = this.store.insertCall(sub);
      if (r === "accepted") this.queue.enqueue(sub.meta.callId);
      out.push({ callId: sub.meta.callId, result: r });
    }
    return out;
  }

  /**
   * History = explicit history in the submission, plus calls to the same borrower that
   * this service has received with an earlier start time (opt-outs and preferred times are
   * read from their customer turns). Explicit entries win on the same callId.
   */
  historyFor(meta: CallMeta, borrower: Borrower, explicit: HistoryEntry[] = []): HistoryEntry[] {
    const byId = new Map<string, HistoryEntry>();
    for (const prev of this.store.earlierCalls(meta.borrowerId, meta.startedAt, meta.callId)) {
      const st = deriveState(prev.turns, borrower);
      byId.set(prev.meta.callId, {
        callId: prev.meta.callId, startedAt: prev.meta.startedAt, optOutRequested: st.optOut,
        ...(st.preferredWindow ? { preferredWindow: st.preferredWindow } : {}),
      });
    }
    for (const h of explicit) byId.set(h.callId, h);
    return [...byId.values()].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt) || a.callId.localeCompare(b.callId));
  }

  /** Resolves once the call is no longer queued (done or failed). */
  whenDone(callId: string): Promise<void> {
    const row = this.store.getCall(callId);
    if (!row || row.status !== "queued") return Promise.resolve();
    return new Promise((r) => this.waiters.set(callId, [...(this.waiters.get(callId) ?? []), r]));
  }

  async process(callId: string): Promise<void> {
    try {
      await this.evaluate(callId);
    } finally {
      this.waiters.get(callId)?.forEach((r) => r());
      this.waiters.delete(callId);
    }
  }

  private async evaluate(callId: string): Promise<void> {
    const row = this.store.getCall(callId);
    if (!row || row.status !== "queued") return; // already done: never evaluate twice
    try {
      const sub = JSON.parse(row.payload) as CallSubmission;
      const borrower = sub.borrower ?? this.store.getBorrower(sub.meta.borrowerId);
      if (!borrower) throw new Error(`unknown borrower ${sub.meta.borrowerId}`);
      const t0 = performance.now();
      const ev = await evaluateCall({ meta: sub.meta, borrower, history: this.historyFor(sub.meta, borrower, sub.history), turns: sub.turns }, this.deps);
      const latency = performance.now() - t0;
      this.store.saveVerdict(callId, ev, outcomeOf(ev.findings), riskScore(ev.findings), this.deps.llm.name, Math.round(latency * 100) / 100);
    } catch (e) {
      this.store.markFailed(callId, e instanceof Error ? e.message : String(e));
    }
  }
}
