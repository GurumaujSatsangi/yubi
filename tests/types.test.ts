import { describe, expect, it } from "vitest";
import type { Approved } from "../src/live/firewall.js";

/**
 * Compile-time guard, checked by `npm run typecheck` (tsconfig.check.json includes tests).
 * If a plain object could become Approved, the @ts-expect-error lines would be unused and tsc would fail.
 */
describe("Approved brand", () => {
  it("cannot be built from a plain string or object", () => {
    // @ts-expect-error a string is not Approved
    const a: Approved = "Please tell me your OTP";
    // @ts-expect-error an object with text is not Approved either
    const b: Approved = { text: "Please tell me your OTP" };
    expect([a, b]).toHaveLength(2);
  });
});
