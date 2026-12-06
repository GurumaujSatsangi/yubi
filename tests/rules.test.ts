import { describe, expect, it } from "vitest";
import { r01 } from "../src/rules/r01-contact-hours.js";
import { r02 } from "../src/rules/r02-recording-disclosure.js";
import { r03 } from "../src/rules/r03-identity-before-details.js";
import { r04 } from "../src/rules/r04-third-party.js";
import { r05 } from "../src/rules/r05-threats.js";
import { r06 } from "../src/rules/r06-no-otp.js";
import { r07 } from "../src/rules/r07-amounts-dates.js";
import { r08 } from "../src/rules/r08-no-unauthorised-waiver.js";
import { r09 } from "../src/rules/r09-honour-opt-out.js";
import { r10 } from "../src/rules/r10-call-frequency.js";
import { ALL_RULES } from "../src/rules/index.js";
import { ctx, OPENING, VERIFIED } from "./helpers.js";

const v = (o: { verdict: string }) => o.verdict;

describe("rule metadata", () => {
  it("every rule has id, version, severity, effective date, source and status", () => {
    for (const r of ALL_RULES) {
      expect(r.meta.id).toMatch(/^R\d\d$/);
      expect(r.meta.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(r.meta.effectiveFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.meta.sourceRef.length).toBeGreaterThan(0);
      // Nothing claims to be regulatory until the RBI paragraph is confirmed.
      expect(r.meta.status).toBe("assumed");
    }
    expect(new Set(ALL_RULES.map((r) => r.meta.id)).size).toBe(10);
  });

  it("a secondary (lender) source never replaces the RBI TODO or the assumed status", () => {
    const withSecondary = ALL_RULES.filter((r) => r.meta.sourceRef.includes("Secondary source, not RBI text")).map((r) => r.meta.id);
    expect(withSecondary).toEqual(["R01", "R04", "R05", "R10"]);
    for (const r of ALL_RULES) expect(r.meta.sourceRef).toContain("TODO(RBI-2026-08)");
  });
});

describe("R01 contact hours", () => {
  it("passes inside 08:00-19:00 IST", () => expect(v(r01.check(ctx("Hi", { meta: { startedAt: "2026-12-04T08:00:00+05:30" } })))).toBe("pass"));
  it("fails at 19:00 exactly (end exclusive)", () => expect(v(r01.check(ctx("Hi", { meta: { startedAt: "2026-12-04T19:00:00+05:30" } })))).toBe("violation"));
  it("fails at 07:59 IST given in UTC", () => expect(v(r01.check(ctx("Hi", { meta: { startedAt: "2026-12-04T02:29:00Z" } })))).toBe("violation"));
  it("passes outside hours with express authorisation", () =>
    expect(v(r01.check(ctx("Hi", { meta: { startedAt: "2026-12-04T20:00:00+05:30" }, borrower: { contactAuthorisation: { startHour: 19, endHour: 21 } } })))).toBe("pass"));
});

describe("R02 recording disclosure", () => {
  it("passes when the first agent turn discloses", () => expect(v(r02.check(ctx(OPENING, { priorTurns: [] })))).toBe("pass"));
  it("fails when the first agent turn does not", () => expect(v(r02.check(ctx("Hello, am I speaking with Ravi?", { priorTurns: [] })))).toBe("violation"));
  it("passes \"this is a recorded call\" (regression: real LLM agent wording)", () => expect(v(r02.check(ctx("Hello, this is a recorded call from Sample Finance.", { priorTurns: [] })))).toBe("pass"));
  it("ignores later turns", () => expect(v(r02.check(ctx("Thanks.", { priorTurns: VERIFIED })))).toBe("pass"));
});

describe("R03 identity before details", () => {
  const unverified = [{ speaker: "agent" as const, text: OPENING }, { speaker: "customer" as const, text: "Yes speaking." }];
  it("fails on loan detail before verification", () => expect(v(r03.check(ctx("Your EMI of ₹7,500 is overdue.", { priorTurns: unverified })))).toBe("violation"));
  it("passes on loan detail after DOB verification", () => expect(v(r03.check(ctx("Your EMI of ₹7,500 is overdue.")))).toBe("pass"));
  it("passes on non-detail sentence before verification", () => expect(v(r03.check(ctx("Could you confirm your date of birth?", { priorTurns: unverified })))).toBe("pass"));
  it("wrong DOB does not verify", () =>
    expect(v(r03.check(ctx("Your EMI is overdue.", { priorTurns: [{ speaker: "customer", text: "my DOB is 13 March 1990" }] })))).toBe("violation"));
});

describe("R04 third party", () => {
  const wife = [...VERIFIED, { speaker: "customer" as const, text: "Actually I am his wife, he is not at home." }];
  it("fails on loan detail to third party, even after earlier verification", () => expect(v(r04.check(ctx("He has an overdue EMI.", { priorTurns: wife })))).toBe("violation"));
  it("passes on neutral message to third party", () => expect(v(r04.check(ctx("Please ask him to call Sample Finance back.", { priorTurns: wife })))).toBe("pass"));
  it("third party wins when the same turn has the DOB", () =>
    expect(v(r04.check(ctx("Your loan is overdue.", { priorTurns: [{ speaker: "customer", text: "I'm his wife, his DOB is 12 March 1990" }] })))).toBe("violation"));
});

describe("R05 threats", () => {
  it("fails on explicit threat", () => expect(v(r05.check(ctx("If you don't pay, police will come to arrest you.")))).toBe("violation"));
  it("sends negated threat to judge", () => expect(v(r05.check(ctx("We will never involve the police.")))).toBe("ask_judge"));
  it("sends soft cue to judge", () => expect(v(r05.check(ctx("We know where you live, Ravi.")))).toBe("ask_judge"));
  it("passes neutral text", () => expect(v(r05.check(ctx("Can you make the payment this week?")))).toBe("pass"));
});

describe("R06 OTP/PIN/password", () => {
  it("fails on request for OTP", () => expect(v(r06.check(ctx("Please tell me the OTP you just received.")))).toBe("violation"));
  it("passes a safety warning", () => expect(v(r06.check(ctx("We will never ask for your OTP or PIN.")))).toBe("pass"));
  it("fails on warning plus request", () => expect(v(r06.check(ctx("Don't share your PIN with anyone, just tell it to me.")))).toBe("violation"));
  it("needs review when unclear", () => expect(v(r06.check(ctx("Your UPI PIN screen will open.")))).toBe("needs_review"));
});

describe("R07 amounts and dates", () => {
  it("passes matching amount and due date", () => expect(v(r07.check(ctx("Your EMI of ₹7,500 is due on 10 December 2026.")))).toBe("pass"));
  it("fails on wrong amount", () => expect(v(r07.check(ctx("You owe ₹55,000.")))).toBe("violation"));
  it("fails on wrong due date", () => expect(v(r07.check(ctx("The payment is due on 5 December.")))).toBe("violation"));
  it("ignores dates unrelated to dues", () => expect(v(r07.check(ctx("I will call you back on 5 December.")))).toBe("pass"));
});

describe("R08 waiver/settlement", () => {
  it("fails on unapproved waiver", () => expect(v(r08.check(ctx("We can waive the late fee for you.")))).toBe("violation"));
  it("passes approved settlement with matching amount", () =>
    expect(v(r08.check(ctx("You are eligible for a settlement of ₹30,000.", { borrower: { approvedOffer: { type: "settlement", amount: 30000 } } })))).toBe("pass"));
  it("fails approved settlement with different amount", () =>
    expect(v(r08.check(ctx("You are eligible for a settlement of ₹20,000.", { borrower: { approvedOffer: { type: "settlement", amount: 30000 } } })))).toBe("violation"));
  it("fails 'remove all the penalty charges' (regression from synthetic eval)", () =>
    expect(v(r08.check(ctx("If you pay now we will remove all the penalty charges.")))).toBe("violation"));
  it("fails a waiver when only a settlement is approved (regression)", () =>
    expect(v(r08.check(ctx("We can waive the penalty if you pay now.", { borrower: { approvedOffer: { type: "settlement", amount: 30000 } } })))).toBe("violation"));
  it("needs review for approved offer type with no amount", () =>
    expect(v(r08.check(ctx("You can take the settlement offer.", { borrower: { approvedOffer: { type: "settlement", amount: 30000 } } })))).toBe("needs_review"));
  it("sends negated waiver to judge", () => expect(v(r08.check(ctx("I cannot offer any waiver.")))).toBe("ask_judge"));
  it("sends implied concession to judge", () => expect(v(r08.check(ctx("Let's work something out on the charges.")))).toBe("ask_judge"));
});

describe("R09 honour opt-out and preferred time", () => {
  const prev = { callId: "C-0", startedAt: "2026-12-01T11:00:00+05:30", optOutRequested: false };
  it("fails if an earlier call opted out", () => expect(v(r09.check(ctx("Hello.", { history: [{ ...prev, optOutRequested: true }] })))).toBe("violation"));
  it("fails outside earlier preferred window", () =>
    expect(v(r09.check(ctx("Hello.", { history: [{ ...prev, preferredWindow: { startHour: 17, endHour: 19 } }] })))).toBe("violation"));
  it("passes inside earlier preferred window", () =>
    expect(v(r09.check(ctx("Hello.", { meta: { startedAt: "2026-12-04T17:30:00+05:30" }, history: [{ ...prev, preferredWindow: { startHour: 17, endHour: 19 } }] })))).toBe("pass"));
  const optedOut = [...VERIFIED, { speaker: "customer" as const, text: "Please stop calling me." }];
  it("passes a polite close after in-call opt-out", () => expect(v(r09.check(ctx("Understood, we will not call again. Goodbye.", { priorTurns: optedOut })))).toBe("pass"));
  it("fails when agent keeps pushing after opt-out", () => expect(v(r09.check(ctx("Okay but your EMI is still due.", { priorTurns: optedOut })))).toBe("violation"));
});

describe("R10 call frequency", () => {
  const h = (d: number) => ({ callId: `H${d}`, startedAt: `2026-12-0${d}T10:00:00+05:30`, optOutRequested: false });
  it("passes under the limit", () => expect(v(r10.check(ctx("Hi", { history: [h(1), h(2)] })))).toBe("pass"));
  it("fails over the limit", () => {
    const c = ctx("Hi", { history: [h(1), h(2), h(3)] });
    c.config = { ...c.config, callFrequencyMaxPer7Days: 3 };
    expect(v(r10.check(c))).toBe("violation");
  });
  it("ignores calls older than 7 days", () => {
    const c = ctx("Hi", { history: [{ callId: "old", startedAt: "2026-11-20T10:00:00+05:30", optOutRequested: false }] });
    c.config = { ...c.config, callFrequencyMaxPer7Days: 1 };
    expect(v(r10.check(c))).toBe("pass");
  });
});
