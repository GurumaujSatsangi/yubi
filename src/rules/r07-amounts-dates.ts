import type { Rule } from "../types.js";
import { dateMatches, extractAmounts, extractDates, lower } from "../engine/patterns.js";
import { meta } from "./common.js";

const DUE_CONTEXT = /\b(due|overdue|deadline|pay (by|before|on)|payment (date|by|before)|last date)\b/;

/** Amounts must equal the record's outstanding, EMI, or approved offer; due dates must equal the record's due date. */
export const r07: Rule = {
  meta: meta({ id: "R07", name: "Amounts and due dates match the record", version: "1.0.0", severity: "high", semantic: false }),
  check(ctx) {
    const b = ctx.borrower;
    const allowed = [b.outstandingAmount, b.emiAmount, ...(b.approvedOffer ? [b.approvedOffer.amount] : [])];
    for (const a of extractAmounts(ctx.sentence)) {
      if (!allowed.some((x) => Math.abs(x - a) < 0.5))
        return { verdict: "violation", reason: `amount ₹${a} not in record (outstanding ₹${b.outstandingAmount}, EMI ₹${b.emiAmount})` };
    }
    if (DUE_CONTEXT.test(lower(ctx.sentence))) {
      for (const d of extractDates(ctx.sentence)) {
        if (!dateMatches(d, b.dueDate))
          return { verdict: "violation", reason: `date ${d.day}/${d.month}${d.year ? "/" + d.year : ""} does not match due date ${b.dueDate}` };
      }
    }
    return { verdict: "pass", reason: "amounts and dates consistent with record" };
  },
};
