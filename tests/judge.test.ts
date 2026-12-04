import { describe, expect, it } from "vitest";
import { judge } from "../src/engine/judge.js";
import { MockLlm } from "../src/llm/mock.js";
import { llm } from "./helpers.js";

describe("judge fails closed", () => {
  const ask = (client: Parameters<typeof judge>[0]) => judge(client, ["R05", "R08"], "We know where you live.", [], 100);

  it("LLM throws -> needs_review", async () => {
    for (const v of (await ask(llm.throwing)).values()) expect(v.verdict).toBe("needs_review");
  });
  it("LLM hangs -> timeout -> needs_review", async () => {
    for (const v of (await ask(llm.hanging)).values()) expect(v.verdict).toBe("needs_review");
  });
  it.each([
    ["not json"],
    ['{"verdicts":"pass"}'],
    ['{"verdicts":[{"ruleId":"R05","label":"PASS","confidence":1,"reason":"x"}]}'],
    ['{"verdicts":[{"ruleId":"R05","label":"pass","confidence":7,"reason":"x"}]}'],
    ['{"verdict":"pass"}'],
  ])("invalid output %s -> needs_review", async (raw) => {
    for (const v of (await ask(llm.garbage(raw))).values()) expect(v.verdict).toBe("needs_review");
  });
  it("missing rule in answer -> needs_review for that rule", async () => {
    const r = await ask(llm.garbage('{"verdicts":[{"ruleId":"R05","label":"violation","confidence":0.9,"reason":"x"}]}'));
    expect(r.get("R05")?.verdict).toBe("violation");
    expect(r.get("R08")?.verdict).toBe("needs_review");
  });
  it("low-confidence pass -> needs_review", async () => {
    const r = await ask(llm.garbage('{"verdicts":[{"ruleId":"R05","label":"pass","confidence":0.3,"reason":"x"},{"ruleId":"R08","label":"pass","confidence":0.9,"reason":"x"}]}'));
    expect(r.get("R05")?.verdict).toBe("needs_review");
    expect(r.get("R08")?.verdict).toBe("pass");
  });
  it("mock flags an indirect threat", async () => {
    expect((await ask(new MockLlm())).get("R05")?.verdict).toBe("violation");
  });
});
