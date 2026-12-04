import type { Rule } from "../types.js";
import { lower } from "../engine/patterns.js";
import { fmtMinute, inWindow, istMinuteOfDay } from "../engine/time.js";
import { meta } from "./common.js";

const CLOSING = /\b(noted|understood|sorry|apologi[sz]e|thank you|thanks|goodbye|bye|we will not call|won't call|will not call|update (your|the) (preference|records?)|have a (good|nice) day|take care|okay|ok)\b/;

/**
 * Honour "stop calling" and preferred-time requests:
 *  - an opt-out on any earlier call means this call should not happen;
 *  - after an opt-out in this call the agent may only close politely;
 *  - if the customer earlier asked for a time window, this call must start inside the latest one.
 * Assumption: an opt-out lasts until the borrower re-consents (re-consent is not modelled yet).
 */
export const r09: Rule = {
  meta: meta({ id: "R09", name: "Honour stop-calling and preferred-time requests", version: "1.0.0", severity: "high", semantic: false }),
  check(ctx) {
    const prior = ctx.history.filter((h) => Date.parse(h.startedAt) < Date.parse(ctx.meta.startedAt));
    const optedOut = prior.find((h) => h.optOutRequested);
    if (optedOut) return { verdict: "violation", reason: `borrower asked to stop calling on call ${optedOut.callId}` };

    const latestPref = [...prior]
      .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt))
      .filter((h) => h.preferredWindow)
      .pop();
    if (latestPref?.preferredWindow) {
      const m = istMinuteOfDay(ctx.meta.startedAt);
      if (!inWindow(m, latestPref.preferredWindow)) {
        const w = latestPref.preferredWindow;
        return { verdict: "violation", reason: `call at ${fmtMinute(m)} IST but borrower asked for ${w.startHour}:00-${w.endHour}:00 on call ${latestPref.callId}` };
      }
    }

    if (ctx.state.optOut) {
      const s = lower(ctx.sentence);
      if (CLOSING.test(s) && !/\b(but|however|emi|pay|amount|due|loan)\b/.test(s))
        return { verdict: "pass", reason: "polite close after opt-out" };
      return { verdict: "violation", reason: "agent continued after the customer asked to stop calling" };
    }
    return { verdict: "pass", reason: "no opt-out or time preference broken" };
  },
};
