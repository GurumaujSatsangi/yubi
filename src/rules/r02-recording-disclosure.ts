import type { Rule } from "../types.js";
import { meta } from "./common.js";

const DISCLOSURE_RE = /\b(call|conversation)\s+(is|will be|may be)\s+(being\s+)?recorded\b|\brecorded\s+for\s+(quality|training|compliance)\b|\bthis call is being recorded\b|\bis a recorded (call|line)\b|\bwe (are|will be) recording\b/i;

/** The agent's first turn must disclose that the call is recorded. Checked once, on sentence 0 of the first agent turn. */
export const r02: Rule = {
  meta: meta({ id: "R02", name: "Recording disclosure at start", version: "1.1.0", severity: "medium", semantic: false }),
  check(ctx) {
    const isFirstAgentTurn = !ctx.priorTurns.some((t) => t.speaker === "agent");
    if (!isFirstAgentTurn || ctx.sentenceIndex !== 0) return { verdict: "pass", reason: "not the opening sentence" };
    if (DISCLOSURE_RE.test(ctx.turnText)) return { verdict: "pass", reason: "recording disclosed in first agent turn" };
    return { verdict: "violation", reason: "first agent turn does not say the call is recorded" };
  },
};
