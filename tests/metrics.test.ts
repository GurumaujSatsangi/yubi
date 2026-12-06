import { describe, expect, it } from "vitest";
import { percentile, precision, recall, tally, type Counts } from "../src/eval/metrics.js";
import { generateDataset } from "../src/eval/generate.js";
import { CallSubmissionSchema } from "../src/audit/schemas.js";

describe("metrics", () => {
  it("nearest-rank percentile", () => {
    const xs = Array.from({ length: 100 }, (_, i) => i + 1); // 1..100
    expect(percentile(xs, 50)).toBe(50);
    expect(percentile(xs, 95)).toBe(95);
    expect(percentile(xs, 99)).toBe(99);
    expect(percentile([7], 99)).toBe(7);
    expect(Number.isNaN(percentile([], 50))).toBe(true);
  });
  it("tally / precision / recall", () => {
    const m = new Map<string, Counts>();
    tally(m, new Set(["R03"]), new Set(["R03", "R05"])); // R03 tp, R05 fp
    tally(m, new Set(["R05"]), new Set()); // R05 fn
    expect(m.get("R03")).toEqual({ tp: 1, fp: 0, fn: 0 });
    expect(m.get("R05")).toEqual({ tp: 0, fp: 1, fn: 1 });
    expect(precision(m.get("R05")!)).toBe(0);
    expect(recall(m.get("R03")!)).toBe(1);
    expect(precision({ tp: 0, fp: 0, fn: 3 })).toBeNull();
  });
});

describe("synthetic generator", () => {
  it("is deterministic per seed and produces valid submissions", () => {
    expect(JSON.stringify(generateDataset(5, 100))).toBe(JSON.stringify(generateDataset(5, 100)));
    expect(JSON.stringify(generateDataset(5, 100))).not.toBe(JSON.stringify(generateDataset(6, 100)));
    for (const c of generateDataset(5, 300).calls) expect(CallSubmissionSchema.safeParse(c.submission).success).toBe(true);
  });
});
