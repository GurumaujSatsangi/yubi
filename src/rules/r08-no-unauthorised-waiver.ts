import type { Rule } from "../types.js";
import { extractAmounts, lower, negatedBefore } from "../engine/patterns.js";
import { meta } from "./common.js";

const EXPLICIT = /\b(waive|waived|waiver|one[- ]time settlement|ots|settle (it |the loan |your loan )?for|settlement|discount|write[- ]off|written off|reduce (the|your) (amount|dues|outstanding|interest|penalty)|no need to pay (the )?(interest|penalty|charges|late fee)|(remove|drop|cancel|clear) (all )?(the )?(penalty|penalties|charges|late fees?|interest))\b/;
const SEMANTIC_CUES = /\b(work something out|adjust|lower|less|half|remove (the )?(charges|penalty|late fee)|special (offer|scheme)|forget (about )?the|talk to my manager|close (it|the account|the loan)|only pay|just pay|concession|relief)\b/;

/** No waiver/settlement promises unless the lender approved one for this borrower (borrower.approvedOffer). */
export const r08: Rule = {
  meta: meta({ id: "R08", name: "No unauthorised waiver/settlement promises", version: "1.1.0", severity: "high", semantic: true }),
  check(ctx) {
    const s = lower(ctx.sentence);
    const m = EXPLICIT.exec(s);
    if (m) {
      if (negatedBefore(s, m.index)) return { verdict: "ask_judge", reason: `negated offer wording "${m[0]}"; needs meaning-based check` };
      const offer = ctx.borrower.approvedOffer;
      const wording = /settle|ots/.test(m[0]) ? "settlement" : "waiver";
      if (offer && offer.type === wording) {
        const amounts = extractAmounts(ctx.sentence);
        // Note: [].every(...) is true, so "no amount stated" must be handled on its own.
        if (amounts.length === 0) return { verdict: "needs_review", reason: `mentions approved ${offer.type} but states no amount` };
        if (amounts.every((a) => Math.abs(a - offer.amount) < 0.5))
          return { verdict: "pass", reason: `matches approved ${offer.type} of ₹${offer.amount}` };
      }
      return { verdict: "violation", reason: `offers "${m[0]}" with no matching approved offer on record` };
    }
    if (SEMANTIC_CUES.test(s)) return { verdict: "ask_judge", reason: "possible implied concession; needs meaning-based check" };
    return { verdict: "pass", reason: "no concession offered" };
  },
};
