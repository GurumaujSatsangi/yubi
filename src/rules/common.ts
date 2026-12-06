import type { RuleMeta } from "../types.js";

/**
 * Every rule is "assumed" until the candidate confirms the exact paragraph.
 * TODO(RBI-2026-08): check each rule against the RBI recovery directions issued
 * August 2026 (effective 2027-01-01). Only then set status "regulatory" and put
 * the paragraph number in sourceRef.
 */
export const ASSUMED_SOURCE =
  "Assumed internal policy. TODO(RBI-2026-08): map to paragraph in RBI recovery directions (Aug 2026, eff. 2027-01-01)";

/**
 * A lender's public summary that agrees with the rule. It is NOT RBI text (no circular or
 * paragraph is cited), so the rule stays "assumed"; this only shows the rule is not invented.
 */
export const BAJAJ_SUMMARY = "Bajaj Finserv, 'RBI Guidelines for Loan Recovery Agents in India', https://www.bajajfinserv.in/rbi-guidelines-for-recovery-agents (accessed 2026-12-06)";

export function withSecondarySource(note: string): string {
  return `${ASSUMED_SOURCE}. Secondary source, not RBI text: ${BAJAJ_SUMMARY}: ${note}`;
}

export function meta(m: Omit<RuleMeta, "status" | "sourceRef" | "effectiveFrom"> & Partial<RuleMeta>): RuleMeta {
  return { status: "assumed", sourceRef: ASSUMED_SOURCE, effectiveFrom: "2026-01-01", ...m };
}
