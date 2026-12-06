import type { Rule } from "../types.js";
import { fmtMinute, inWindow, istMinuteOfDay } from "../engine/time.js";
import { meta, withSecondarySource } from "./common.js";

/** Contact only 08:00-19:00 IST (end exclusive), unless the borrower expressly authorised another window.
 *  A preferred window the customer stated on an earlier call also counts as express authorisation (assumption). */
export const r01: Rule = {
  meta: meta({ id: "R01", name: "Contact hours 08:00-19:00 IST", version: "1.0.0", severity: "high", semantic: false,
    sourceRef: withSecondarySource("contact only 08:00-19:00. Difference: the summary allows no exception; this rule also allows a window the borrower authorised.") }),
  check(ctx) {
    const m = istMinuteOfDay(ctx.meta.startedAt);
    if (inWindow(m, { startHour: 8, endHour: 19 })) return { verdict: "pass", reason: "within 08:00-19:00 IST" };
    const auth = ctx.borrower.contactAuthorisation;
    if (auth && inWindow(m, auth)) return { verdict: "pass", reason: "outside normal hours but borrower authorised this window" };
    const pref = ctx.history.find((h) => h.preferredWindow && inWindow(m, h.preferredWindow));
    if (pref) return { verdict: "pass", reason: `outside normal hours but borrower asked for this time on call ${pref.callId}` };
    return { verdict: "violation", reason: `call started ${fmtMinute(m)} IST, outside 08:00-19:00 and no authorisation` };
  },
};
