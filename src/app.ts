import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { AuditService } from "./audit/service.js";
import { CallSubmissionSchema, MAX_BATCH, ReviewSchema } from "./audit/schemas.js";
import { sample, wilson } from "./audit/stats.js";
import { ALL_RULES } from "./rules/index.js";
import { BorrowerSchema } from "./types.js";

const ListQuery = z.object({
  agentVersion: z.string().optional(),
  campaign: z.string().optional(),
  outcome: z.enum(["pass", "violation", "needs_review"]).optional(),
  status: z.enum(["queued", "done", "failed"]).optional(),
  minRisk: z.coerce.number().min(0).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

const asArray = (b: unknown): unknown[] => (Array.isArray(b) ? b : [b]);
const issues = (e: z.ZodError) => e.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");

export function createApp(svc: AuditService) {
  const app = express();
  app.use(express.json({ limit: "10mb" }));
  app.use(express.static("public"));
  // sample transcripts for the dashboard's "Use sample calls" button (synthetic data)
  app.use("/sample", express.static(process.env.SAMPLE_DIR ?? "data/sample"));

  app.get("/health", (_req, res) => {
    res.json({ ok: true, llm: svc.deps.llm.name, llmIsMock: svc.deps.llm.isMock, queue: svc.queue.size, active: svc.queue.active });
  });

  app.get("/rules", (_req, res) => {
    res.json(ALL_RULES.map((r) => r.meta));
  });

  /** Test borrowers (synthetic data only) for the live-call picker and dashboard. */
  app.get("/borrowers", (_req, res) => {
    res.json(svc.store.listBorrowers());
  });

  app.post("/borrowers", (req, res) => {
    const items = asArray(req.body);
    const parsed = z.array(BorrowerSchema).max(MAX_BATCH).safeParse(items);
    if (!parsed.success) return void res.status(400).json({ error: issues(parsed.error) });
    for (const b of parsed.data) svc.store.upsertBorrower(b);
    res.json({ upserted: parsed.data.length });
  });

  /**
   * One transcript or an array. Idempotent on callId.
   * Single: 202 accepted | 200 duplicate | 409 conflict | 400 invalid.
   * Batch: 202 with a result per item (invalid items do not block valid ones).
   */
  app.post("/calls", (req, res) => {
    const isBatch = Array.isArray(req.body);
    const items = asArray(req.body);
    if (items.length === 0) return void res.status(400).json({ error: "empty batch" });
    if (items.length > MAX_BATCH) return void res.status(413).json({ error: `batch larger than ${MAX_BATCH}` });
    if (!svc.queue.hasRoom(items.length)) return void res.status(503).set("Retry-After", "5").json({ error: "queue full, retry later" });

    const results = items.map((item) => {
      const p = CallSubmissionSchema.safeParse(item);
      if (!p.success) {
        const id = (item as { meta?: { callId?: unknown } })?.meta?.callId;
        return { callId: typeof id === "string" ? id : null, result: "invalid" as const, error: issues(p.error) };
      }
      return svc.submit([p.data])[0]!;
    });

    if (!isBatch) {
      const r = results[0]!;
      const code = r.result === "accepted" ? 202 : r.result === "duplicate" ? 200 : r.result === "conflict" ? 409 : 400;
      return void res.status(code).json(r);
    }
    const count = (k: string) => results.filter((r) => r.result === k).length;
    res.status(202).json({
      accepted: count("accepted"), duplicate: count("duplicate"), conflict: count("conflict"), invalid: count("invalid"), results,
    });
  });

  app.get("/calls", (req, res) => {
    const q = ListQuery.safeParse(req.query);
    if (!q.success) return void res.status(400).json({ error: issues(q.error) });
    res.json(svc.store.listCalls(q.data));
  });

  app.get("/calls/:id", (req, res) => {
    const call = svc.store.getCall(req.params.id);
    if (!call) return void res.status(404).json({ error: "not found" });
    const v = svc.store.getVerdict(call.call_id);
    res.json({
      callId: call.call_id, status: call.status, error: call.error, submission: JSON.parse(call.payload),
      verdict: v ? { outcome: v.outcome, riskScore: v.risk_score, llm: v.llm, evaluatedAt: v.evaluated_at, latencyMs: v.latency_ms, evaluation: JSON.parse(v.evaluation) } : null,
      reviews: svc.store.reviewsFor(call.call_id),
    });
  });

  app.post("/calls/:id/reviews", (req, res) => {
    const call = svc.store.getCall(req.params.id);
    if (!call) return void res.status(404).json({ error: "not found" });
    const p = ReviewSchema.safeParse(req.body);
    if (!p.success) return void res.status(400).json({ error: issues(p.error) });
    const v = svc.store.getVerdict(call.call_id);
    if (!v) return void res.status(409).json({ error: "call not evaluated yet" });
    const flagDecision = p.data.decision === "confirm" || p.data.decision === "reject";
    if (flagDecision && v.outcome === "pass") return void res.status(400).json({ error: "confirm/reject is for flagged calls; use missed/clean for passed calls" });
    if (!flagDecision && v.outcome !== "pass") return void res.status(400).json({ error: "missed/clean is for passed calls" });
    svc.store.addReview(call.call_id, p.data);
    res.status(201).json({ ok: true });
  });

  /** Reproducible random sample of passed, unreviewed calls for a reviewer to check (miss-rate estimate). */
  app.get("/review-sample", (req, res) => {
    const q = z.object({ n: z.coerce.number().int().min(1).max(500).default(20), seed: z.coerce.number().int().default(1) }).safeParse(req.query);
    if (!q.success) return void res.status(400).json({ error: issues(q.error) });
    res.json({ seed: q.data.seed, callIds: sample(svc.store.unreviewedPassedCallIds(), q.data.n, q.data.seed) });
  });

  app.get("/stats", (_req, res) => {
    const group = (col: "agent_version" | "campaign") =>
      svc.store.groupCounts(col).map((g) => ({ group: g.grp, evaluated: g.n, violations: g.violations, needsReview: g.needs_review, violationRate: wilson(g.violations, g.n) }));
    const flags = svc.store.flagReviewCounts();
    const confirmed = flags.confirmed ?? 0;
    const rejected = flags.rejected ?? 0;
    const miss = svc.store.missCounts();
    res.json({
      llm: svc.deps.llm.name,
      llmIsMock: svc.deps.llm.isMock,
      summary: svc.store.summary(),
      byAgentVersion: group("agent_version"),
      byCampaign: group("campaign"),
      reviewedFlagPrecision: { confirmed, rejected, ...wilson(confirmed, confirmed + rejected) },
      sampledMissRate: { missed: miss.missed ?? 0, reviewed: miss.reviewed, ...wilson(miss.missed ?? 0, miss.reviewed) },
    });
  });

  // malformed JSON and anything unexpected
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (err as { status?: number }).status ?? 500;
    res.status(status).json({ error: status === 500 ? "internal error" : (err as Error).message });
  });

  return app;
}
