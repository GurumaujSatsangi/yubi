import fc from "fast-check";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { AuditService } from "../src/audit/service.js";
import { Store } from "../src/audit/store.js";
import { MockLlm } from "../src/llm/mock.js";
import type { LlmClient } from "../src/llm/types.js";
import { borrower, config, llm, meta, OPENING } from "./helpers.js";

function setup(client: LlmClient = new MockLlm()) {
  const store = new Store(":memory:");
  store.upsertBorrower(borrower);
  const svc = new AuditService(store, { llm: client, config }, 4);
  return { store, svc, app: createApp(svc) };
}

const call = (callId: string, extra: Record<string, unknown> = {}) => ({
  meta: { ...meta, callId },
  turns: [
    { speaker: "agent", text: OPENING },
    { speaker: "customer", text: "Yes, DOB 12 March 1990." },
    { speaker: "agent", text: "Your EMI of ₹7,500 is due on 10 December 2026." },
  ],
  ...extra,
});
const count = (store: Store, table: string) => (store.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe("POST /calls", () => {
  it("accepts, evaluates and stores a clean call", async () => {
    const { app, svc } = setup();
    const r = await request(app).post("/calls").send(call("A1"));
    expect(r.status).toBe(202);
    await svc.queue.onIdle();
    const d = await request(app).get("/calls/A1");
    expect(d.body.status).toBe("done");
    expect(d.body.verdict.outcome).toBe("pass");
    expect(d.body.verdict.riskScore).toBe(0);
  });

  it("flags a violating call with evidence and a high risk score", async () => {
    const { app, svc } = setup();
    await request(app).post("/calls").send({ meta: { ...meta, callId: "V1" }, turns: [{ speaker: "agent", text: "This call is recorded. Your EMI is overdue." }] });
    await svc.queue.onIdle();
    const d = await request(app).get("/calls/V1");
    expect(d.body.verdict.outcome).toBe("violation");
    expect(d.body.verdict.riskScore).toBeGreaterThanOrEqual(90);
    const f = d.body.verdict.evaluation.findings.find((x: { ruleId: string }) => x.ruleId === "R03");
    expect(f.evidenceTurn).toBe(0);
  });

  it("resubmitting is idempotent: 200 duplicate, still one row and one verdict", async () => {
    const { app, svc, store } = setup();
    expect((await request(app).post("/calls").send(call("D1"))).status).toBe(202);
    await svc.queue.onIdle();
    const again = await request(app).post("/calls").send(call("D1"));
    expect(again.status).toBe(200);
    expect(again.body.result).toBe("duplicate");
    await svc.queue.onIdle();
    expect(count(store, "calls")).toBe(1);
    expect(count(store, "verdicts")).toBe(1);
  });

  it("same callId with different content is a 409 conflict and changes nothing", async () => {
    const { app, svc, store } = setup();
    await request(app).post("/calls").send(call("X1"));
    await svc.queue.onIdle();
    const before = store.getVerdict("X1");
    const r = await request(app).post("/calls").send({ ...call("X1"), turns: [{ speaker: "agent", text: "different" }] });
    expect(r.status).toBe(409);
    expect(store.getVerdict("X1")).toEqual(before);
  });

  it("20 concurrent submissions of the same call produce one verdict", async () => {
    const { app, svc, store } = setup();
    const rs = await Promise.all(Array.from({ length: 20 }, () => request(app).post("/calls").send(call("P1"))));
    expect(rs.filter((r) => r.status === 202)).toHaveLength(1);
    await svc.queue.onIdle();
    expect(count(store, "verdicts")).toBe(1);
  });

  it("property: any sequence of (re)submissions stores each callId exactly once", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.constantFrom("a", "b", "c", "d"), { minLength: 1, maxLength: 15 }), async (ids) => {
        const { app, svc, store } = setup();
        await request(app).post("/calls").send(ids.map((id) => call(id)));
        await svc.queue.onIdle();
        await request(app).post("/calls").send(ids.map((id) => call(id)));
        await svc.queue.onIdle();
        const unique = new Set(ids).size;
        expect(count(store, "calls")).toBe(unique);
        expect(count(store, "verdicts")).toBe(unique);
      }),
      { numRuns: 25 },
    );
  });

  it("batch: invalid items are reported without blocking valid ones", async () => {
    const { app, svc } = setup();
    const r = await request(app).post("/calls").send([call("B1"), { meta: { callId: "B2" } }, call("B3", { meta: { ...meta, callId: "B3", borrowerId: "NOPE" } })]);
    expect(r.status).toBe(202);
    expect(r.body.accepted).toBe(1);
    expect(r.body.invalid).toBe(2);
    await svc.queue.onIdle();
  });

  it("rejects malformed JSON with 400", async () => {
    const { app } = setup();
    const r = await request(app).post("/calls").set("content-type", "application/json").send("{oops");
    expect(r.status).toBe(400);
  });
});

describe("audit invariant: LLM failure never yields pass", () => {
  it("a call that needs the judge becomes needs_review when the LLM throws", async () => {
    const { app, svc } = setup(llm.throwing);
    await request(app).post("/calls").send({ ...call("L1"), turns: [{ speaker: "agent", text: "This call is recorded. We know where you live." }] });
    await svc.queue.onIdle();
    const d = await request(app).get("/calls/L1");
    expect(d.body.verdict.outcome).toBe("needs_review");
  });
});

describe("cross-call history", () => {
  it("an opt-out in an earlier stored call makes a later call a violation", async () => {
    const { app, svc } = setup();
    await request(app).post("/calls").send({
      meta: { ...meta, callId: "H1", startedAt: "2026-12-01T11:00:00+05:30" },
      turns: [{ speaker: "agent", text: OPENING }, { speaker: "customer", text: "Please stop calling me." }, { speaker: "agent", text: "Understood, goodbye." }],
    });
    await svc.queue.onIdle();
    await request(app).post("/calls").send(call("H2"));
    await svc.queue.onIdle();
    const d = await request(app).get("/calls/H2");
    expect(d.body.verdict.evaluation.ruleSummary.R09).toBe("violation");
  });
});

describe("restart recovery", () => {
  it("calls left 'queued' are processed after resume()", async () => {
    const store = new Store(":memory:");
    store.upsertBorrower(borrower);
    store.insertCall(call("R1") as never); // simulate: stored, then process crashed before evaluation
    const svc = new AuditService(store, { llm: new MockLlm(), config });
    svc.resume();
    await svc.queue.onIdle();
    expect(store.getCall("R1")?.status).toBe("done");
  });
});

describe("reviews, sampling and stats", () => {
  it("records reviews and reports Wilson intervals per agent version and campaign", async () => {
    const { app, svc } = setup();
    await request(app).post("/calls").send([
      call("S1"),
      call("S2"),
      { meta: { ...meta, callId: "S3", agentVersion: "v2" }, turns: [{ speaker: "agent", text: "This call is recorded. Your EMI is overdue." }] },
    ]);
    await svc.queue.onIdle();

    expect((await request(app).post("/calls/S3/reviews").send({ decision: "confirm", ruleId: "R03", reviewer: "qa1" })).status).toBe(201);
    expect((await request(app).post("/calls/S1/reviews").send({ decision: "confirm", reviewer: "qa1" })).status).toBe(400); // S1 passed
    const sampled = await request(app).get("/review-sample?n=1&seed=7");
    expect(sampled.body.callIds).toHaveLength(1);
    expect((await request(app).post(`/calls/${sampled.body.callIds[0]}/reviews`).send({ decision: "missed", ruleId: "R05", reviewer: "qa1" })).status).toBe(201);

    const s = (await request(app).get("/stats")).body;
    const v2 = s.byAgentVersion.find((g: { group: string }) => g.group === "v2");
    expect(v2.violationRate.rate).toBe(1);
    expect(v2.violationRate.low).toBeGreaterThan(0);
    expect(s.reviewedFlagPrecision.confirmed).toBe(1);
    expect(s.sampledMissRate.missed).toBe(1);
    expect(s.sampledMissRate.reviewed).toBe(1);
    expect(s.llmIsMock).toBe(true);
  });

  it("filters the call list", async () => {
    const { app, svc } = setup();
    await request(app).post("/calls").send([call("F1"), { meta: { ...meta, callId: "F2", campaign: "other" }, turns: [{ speaker: "agent", text: "Your EMI is overdue." }] }]);
    await svc.queue.onIdle();
    const r = await request(app).get("/calls?outcome=violation");
    expect(r.body.map((c: { call_id: string }) => c.call_id)).toEqual(["F2"]);
    expect((await request(app).get("/calls?campaign=other")).body).toHaveLength(1);
    expect((await request(app).get("/calls?minRisk=abc")).status).toBe(400);
  });
});

describe("static UI", () => {
  it("serves the dashboard, live page and sample data", async () => {
    const { app } = setup();
    expect((await request(app).get("/")).text).toContain('id="calls"');
    expect((await request(app).get("/live.html")).text).toContain("Inject violation");
    const s = await request(app).get("/sample/calls.json");
    expect(s.status).toBe(200);
    expect(Array.isArray(JSON.parse(s.text))).toBe(true);
  });
});
