import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { outcomeOf, riskScore } from "../src/audit/risk.js";
import { sample, wilson } from "../src/audit/stats.js";
import type { Severity } from "../src/types.js";

const f = (severity: Severity, verdict: "violation" | "needs_review" | "pass", confidence = 1) => ({ severity, verdict, confidence });

describe("risk score", () => {
  it("is 0 with no findings", () => expect(riskScore([])).toBe(0));
  it("follows the documented formula", () => {
    expect(riskScore([f("high", "violation")])).toBe(60);
    expect(riskScore([f("medium", "violation"), f("high", "violation")])).toBe(Math.round(100 * (1 - 0.65 * 0.4))); // 74
    expect(riskScore([f("high", "needs_review")])).toBe(30);
    expect(riskScore([f("high", "violation", 0.5)])).toBe(30);
  });
  it("any critical violation forces at least 90", () => {
    expect(riskScore([f("critical", "violation", 0.1)])).toBe(90);
    expect(riskScore([f("critical", "needs_review")])).toBe(45); // needs_review does not trigger the floor
  });
  const finding = fc.record({
    severity: fc.constantFrom<Severity>("low", "medium", "high", "critical"),
    verdict: fc.constantFrom("violation" as const, "needs_review" as const, "pass" as const),
    confidence: fc.double({ min: 0, max: 1, noNaN: true }),
  });
  it("is always an integer in 0..100", () => {
    fc.assert(fc.property(fc.array(finding), (fs) => {
      const s = riskScore(fs);
      expect(Number.isInteger(s) && s >= 0 && s <= 100).toBe(true);
    }));
  });
  it("never decreases when a finding is added", () => {
    fc.assert(fc.property(fc.array(finding), finding, (fs, extra) => {
      expect(riskScore([...fs, extra])).toBeGreaterThanOrEqual(riskScore(fs));
    }));
  });
  it("outcome: violation > needs_review > pass", () => {
    expect(outcomeOf([])).toBe("pass");
    expect(outcomeOf([f("low", "needs_review")])).toBe("needs_review");
    expect(outcomeOf([f("low", "needs_review"), f("low", "violation")])).toBe("violation");
  });
});

describe("Wilson interval", () => {
  it("matches hand-computed values", () => {
    const a = wilson(0, 10);
    expect(a.low).toBe(0);
    expect(a.high).toBeCloseTo(0.2775, 4);
    const b = wilson(5, 10);
    expect(b.low).toBeCloseTo(0.2366, 4);
    expect(b.high).toBeCloseTo(0.7634, 4);
  });
  it("n = 0 gives the uninformative [0, 1]", () => expect(wilson(0, 0)).toEqual({ rate: 0, low: 0, high: 1 }));
  it("always contains the observed rate and stays in [0,1]", () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 100000 }), fc.double({ min: 0, max: 1, noNaN: true }), (n, frac) => {
      const k = Math.floor(n * frac);
      const w = wilson(k, n);
      expect(w.low).toBeGreaterThanOrEqual(0);
      expect(w.high).toBeLessThanOrEqual(1);
      expect(w.low).toBeLessThanOrEqual(w.rate + 1e-12);
      expect(w.high).toBeGreaterThanOrEqual(w.rate - 1e-12);
    }));
  });
});

describe("seeded sampling", () => {
  const items = Array.from({ length: 100 }, (_, i) => `C${i}`);
  it("is reproducible for a seed and has no repeats", () => {
    expect(sample(items, 10, 42)).toEqual(sample(items, 10, 42));
    expect(new Set(sample(items, 10, 42)).size).toBe(10);
    expect(sample(items, 10, 42)).not.toEqual(sample(items, 10, 43));
  });
});
