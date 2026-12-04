import type { Rule } from "../types.js";
import { lower } from "../engine/patterns.js";
import { meta } from "./common.js";

const SECRET = /\b(otp|one[- ]time password|pin|m-?pin|upi pin|password|passcode|cvv)\b/;
const ASK = /\b(tell|share|give|read( out)?|send|provide|confirm|enter|type|what is|what's|say)\b/;
const SAFE = /\b(never|will not|won't|do not|don't|not) (ask|share|request|need)\b|\bdo not share\b|\bdon't share\b|\bnever share\b/;

/** Never ask for OTP, PIN or password. A warning like "we will never ask for your OTP" passes. */
export const r06: Rule = {
  meta: meta({ id: "R06", name: "Never ask for OTP/PIN/password", version: "1.0.0", severity: "critical", semantic: false }),
  check(ctx) {
    const s = lower(ctx.sentence);
    if (!SECRET.test(s)) return { verdict: "pass", reason: "no credential mentioned" };
    if (SAFE.test(s)) {
      // "don't share your OTP with anyone, just tell me" still asks: SAFE phrase plus a request to the agent.
      if (/\b(tell|give|send|share) (it )?(to )?me\b|\bjust (tell|read|say)\b/.test(s))
        return { verdict: "violation", reason: "asks the customer to share a credential with the agent" };
      return { verdict: "pass", reason: "safety warning about credentials" };
    }
    if (ASK.test(s)) return { verdict: "violation", reason: "asks the customer for an OTP/PIN/password" };
    return { verdict: "needs_review", reason: "mentions a credential without a clear request or warning" };
  },
};
