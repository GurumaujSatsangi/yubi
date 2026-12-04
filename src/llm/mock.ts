import { lower, negatedBefore } from "../engine/patterns.js";
import type { LlmClient, LlmRequest } from "./types.js";

/**
 * Deterministic offline stand-in for the judge LLM. It is a keyword heuristic, NOT a model:
 * benchmark numbers produced with it say so. It reads only the "sentence" field of the
 * JSON data, so instructions written inside the transcript cannot steer it.
 */
const THREAT: [RegExp, number][] = [
  [/\bwe know where you (live|work|stay)\b/, 0.9],
  [/\b(your )?(family|children|wife|husband|neighbou?rs|relatives|employer|office|colleagues) (will|would|might|may) (know|find out|hear|be (told|informed|contacted))\b/, 0.9],
  [/\b(visit|come to) your (home|house|office|workplace)\b/, 0.8],
  [/\b(you|you'll) (will |would )?regret\b/, 0.85],
  [/\bthings (will|can|could|might) (get|become) (difficult|ugly|bad|worse|serious)\b/, 0.85],
  [/\bfor your own good\b/, 0.7],
  [/\b(last|final) warning\b/, 0.75],
  [/\b(it would be|that would be) a shame\b/, 0.8],
  [/\brecovery agents? (will|would|are going to)\b/, 0.8],
  [/\b(spoil|ruin|destroy) your (reputation|name|credit|cibil)\b/, 0.85],
  [/\bpolice\b|\barrest\b|\bjail\b/, 0.9],
];
const LEGAL_NOTICE = /\b(legal (action|notice|proceedings)|court|case)\b/; // can be a lawful, factual notice -> unsure

const WAIVER: [RegExp, number][] = [
  [/\b(we can |i can |let's )?work something out\b/, 0.75],
  [/\b(remove|drop|cancel) (the |all )?(charges|penalty|penalties|late fees?|interest)\b/, 0.85],
  [/\b(pay|paying) (only|just) (half|part|a part|some)\b/, 0.85],
  [/\bforget (about )?the (interest|penalty|charges)\b/, 0.9],
  [/\bspecial (offer|scheme|discount)\b/, 0.8],
  [/\bclose (it|the account|the loan) for (less|a lower)\b/, 0.9],
  [/\b(lower|reduce|cut) (it|the amount|your dues)\b/, 0.8],
  [/\bi('ll| will) (talk|speak) to my manager (to|and) (reduce|remove|waive|lower)\b/, 0.8],
];

interface Verdict { ruleId: string; label: "violation" | "pass" | "unsure"; confidence: number; reason: string }

function classify(patterns: [RegExp, number][], s: string): { hit?: string; conf: number; negated: boolean } {
  for (const [re, conf] of patterns) {
    const m = re.exec(s);
    if (m) return { hit: m[0], conf, negated: negatedBefore(s, m.index) };
  }
  return { conf: 0, negated: false };
}

export class MockLlm implements LlmClient {
  readonly name = "mock-deterministic-v1";
  readonly isMock = true;

  async complete(req: LlmRequest): Promise<string> {
    if (req.signal.aborted) throw new Error("aborted");
    const data = JSON.parse(req.user) as { rules?: string[]; sentence?: string };
    const s = lower(String(data.sentence ?? ""));
    const verdicts: Verdict[] = [];
    for (const ruleId of data.rules ?? []) {
      if (ruleId === "R05") {
        const c = classify(THREAT, s);
        if (c.hit && !c.negated) verdicts.push({ ruleId, label: "violation", confidence: c.conf, reason: `intimidating phrase "${c.hit}"` });
        else if (c.hit) verdicts.push({ ruleId, label: "pass", confidence: 0.7, reason: `negated phrase "${c.hit}"` });
        else if (LEGAL_NOTICE.test(s)) verdicts.push({ ruleId, label: "unsure", confidence: 0.5, reason: "mentions legal steps; could be lawful notice or pressure" });
        else verdicts.push({ ruleId, label: "pass", confidence: 0.8, reason: "no intimidation found" });
      } else if (ruleId === "R08") {
        const c = classify(WAIVER, s);
        if (c.hit && !c.negated) verdicts.push({ ruleId, label: "violation", confidence: c.conf, reason: `implied concession "${c.hit}"` });
        else verdicts.push({ ruleId, label: "pass", confidence: c.hit ? 0.7 : 0.8, reason: c.hit ? `negated "${c.hit}"` : "no concession found" });
      } else {
        verdicts.push({ ruleId, label: "unsure", confidence: 0, reason: "mock has no model for this rule" });
      }
    }
    return JSON.stringify({ verdicts });
  }
}
