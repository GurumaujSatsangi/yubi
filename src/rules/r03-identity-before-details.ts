import type { Rule } from "../types.js";
import { mentionsLoanDetail } from "../engine/patterns.js";
import { meta } from "./common.js";

export const r03: Rule = {
  meta: meta({ id: "R03", name: "Identity verified before loan details", version: "1.1.0", severity: "critical", semantic: false }),
  check(ctx) {
    if (!mentionsLoanDetail(ctx.sentence)) return { verdict: "pass", reason: "no loan detail" };
    if (ctx.state.identityVerified) return { verdict: "pass", reason: "loan detail after identity verified" };
    return { verdict: "violation", reason: "loan detail shared before identity was verified (DOB or account last 4)" };
  },
};
