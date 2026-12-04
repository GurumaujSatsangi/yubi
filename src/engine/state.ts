import type { Borrower, CallState, Turn } from "../types.js";
import { containsIdentityProof, lower, OPT_OUT_RE, parsePreferredWindow, THIRD_PARTY_RE } from "./patterns.js";

/**
 * Walk the customer turns in order and track what the agent is allowed to do.
 * Customer speech is never blocked; it only changes this state.
 *  - Identity proof (DOB or account last 4) => verified, clears third party.
 *  - Third-party signal ("I'm his wife", "wrong number") => third party, un-verifies
 *    (the person on the line may have changed).
 *  - Opt-out is sticky for the rest of the call.
 */
export function deriveState(turns: readonly Turn[], borrower: Borrower): CallState {
  const state: CallState = { identityVerified: false, thirdParty: false, optOut: false };
  for (const t of turns) {
    if (t.speaker !== "customer") continue;
    const s = lower(t.text);
    if (containsIdentityProof(t.text, borrower.dob, borrower.loanAccountLast4)) {
      state.identityVerified = true;
      state.thirdParty = false;
    }
    // Checked after identity on purpose: "I'm his wife, his DOB is ..." must stay third party.
    if (THIRD_PARTY_RE.test(s)) {
      state.thirdParty = true;
      state.identityVerified = false;
    }
    if (OPT_OUT_RE.test(s)) state.optOut = true;
    const w = parsePreferredWindow(t.text);
    if (w) state.preferredWindow = w;
  }
  return state;
}
