import { describe, expect, it } from "vitest";
import { splitSentences } from "../src/engine/sentences.js";

describe("splitSentences", () => {
  it("splits on . ! ?", () => {
    expect(splitSentences("Hello. How are you? Fine!")).toEqual(["Hello.", "How are you?", "Fine!"]);
  });
  it("does not split inside Rs. amounts or decimals", () => {
    expect(splitSentences("You owe Rs. 7,500.50 today. Thanks.")).toEqual(["You owe Rs. 7,500.50 today.", "Thanks."]);
  });
  it("does not split after Mr.", () => {
    expect(splitSentences("Is this Mr. Kumar? Yes.")).toEqual(["Is this Mr. Kumar?", "Yes."]);
  });
  it("keeps text without final punctuation", () => {
    expect(splitSentences("hello there")).toEqual(["hello there"]);
  });
  it("handles the Hindi danda", () => {
    expect(splitSentences("नमस्ते। धन्यवाद।")).toEqual(["नमस्ते।", "धन्यवाद।"]);
  });
});
