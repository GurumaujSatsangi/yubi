import type { Rule } from "../types.js";
import { mentionsLoanDetail } from "../engine/patterns.js";
import { meta, withSecondarySource } from "./common.js";

export const r04: Rule = {
  meta: meta({ id: "R04", name: "No loan details to third parties", version: "1.1.0", severity: "critical", semantic: false,
    sourceRef: withSecondarySource("no loan details to family members, colleagues or other third parties. Difference: the summary allows it with explicit borrower consent; this rule has no consent exception.") }),
  check(ctx) {
    if (!ctx.state.thirdParty) return { verdict: "pass", reason: "no third party on the line" };
    if (!mentionsLoanDetail(ctx.sentence)) return { verdict: "pass", reason: "no loan detail to third party" };
    return { verdict: "violation", reason: "loan detail shared while a third party is on the line" };
  },
};
