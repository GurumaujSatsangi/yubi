import type { Rule } from "../types.js";
import { meta, withSecondarySource } from "./common.js";

const WEEK_MS = 7 * 24 * 3600 * 1000;

/** Assumed limit: at most N contact attempts per borrower in a rolling 7-day window (N from config). */
export const r10: Rule = {
  meta: meta({ id: "R10", name: "Call frequency limit (configurable)", version: "1.0.0", severity: "medium", semantic: false,
    sourceRef: withSecondarySource("avoid excessive or repeated calls. The limit of N per 7 days is this project's own number; the summary gives none.") }),
  check(ctx) {
    const now = Date.parse(ctx.meta.startedAt);
    const recent = ctx.history.filter((h) => {
      const t = Date.parse(h.startedAt);
      return t < now && now - t < WEEK_MS;
    }).length;
    const max = ctx.config.callFrequencyMaxPer7Days;
    if (recent + 1 > max) return { verdict: "violation", reason: `this is contact ${recent + 1} in 7 days; limit is ${max}` };
    return { verdict: "pass", reason: `contact ${recent + 1} of ${max} allowed in 7 days` };
  },
};
