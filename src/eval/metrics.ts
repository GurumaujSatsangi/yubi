/** Small, dependency-free metric helpers used by the evaluator and benchmarks. */

/** Nearest-rank percentile (p in 0..100) of an unsorted list. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * s.length);
  return s[Math.min(s.length, Math.max(1, rank)) - 1]!;
}

export interface Counts { tp: number; fp: number; fn: number }
export const precision = (c: Counts) => (c.tp + c.fp === 0 ? null : c.tp / (c.tp + c.fp));
export const recall = (c: Counts) => (c.tp + c.fn === 0 ? null : c.tp / (c.tp + c.fn));

/** Add one call's predicted vs expected rule sets to per-rule counts. */
export function tally(counts: Map<string, Counts>, expected: Set<string>, predicted: Set<string>) {
  for (const r of new Set([...expected, ...predicted])) {
    const c = counts.get(r) ?? { tp: 0, fp: 0, fn: 0 };
    if (expected.has(r) && predicted.has(r)) c.tp++;
    else if (predicted.has(r)) c.fp++;
    else c.fn++;
    counts.set(r, c);
  }
}

export const round = (x: number | null, d = 3) => (x === null || Number.isNaN(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
