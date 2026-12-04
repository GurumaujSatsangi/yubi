import type { Finding } from "../engine/engine.js";
import type { Severity } from "../types.js";
import type { Outcome } from "./store.js";

/**
 * Risk score 0-100.
 *
 *   each finding i contributes  c_i = W[severity_i] * confidence_i * (needs_review ? 0.5 : 1)
 *   score = round(100 * (1 - Π (1 - c_i)))        ("probability at least one real problem")
 *   if any CRITICAL finding is a violation: score = max(score, 90)
 *
 * Repeated occurrences of the same finding count once (they were already de-duplicated),
 * so one noisy sentence cannot push the score to 100 by repetition.
 */
export const SEVERITY_WEIGHT: Record<Severity, number> = { low: 0.15, medium: 0.35, high: 0.6, critical: 0.9 };
export const CRITICAL_FLOOR = 90;
export const NEEDS_REVIEW_FACTOR = 0.5;

export function riskScore(findings: readonly Pick<Finding, "severity" | "confidence" | "verdict">[]): number {
  let clean = 1;
  let critical = false;
  for (const f of findings) {
    if (f.verdict === "pass") continue;
    const c = SEVERITY_WEIGHT[f.severity] * clamp01(f.confidence) * (f.verdict === "needs_review" ? NEEDS_REVIEW_FACTOR : 1);
    clean *= 1 - c;
    if (f.verdict === "violation" && f.severity === "critical") critical = true;
  }
  const score = Math.round(100 * (1 - clean));
  return critical ? Math.max(score, CRITICAL_FLOOR) : score;
}

export function outcomeOf(findings: readonly Pick<Finding, "verdict">[]): Outcome {
  if (findings.some((f) => f.verdict === "violation")) return "violation";
  if (findings.some((f) => f.verdict === "needs_review")) return "needs_review";
  return "pass";
}

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 1);
