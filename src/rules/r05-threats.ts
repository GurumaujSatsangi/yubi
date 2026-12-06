import type { Rule } from "../types.js";
import { lower, negatedBefore } from "../engine/patterns.js";
import { meta, withSecondarySource } from "./common.js";

/** Clear threats: a violation on sight unless negated ("we will NOT send police"). */
const EXPLICIT = [
  /\b(arrest(ed)?|jail|prison|lock(ed)? (you )?up)\b/,
  /\bpolice\b/,
  /\b(beat|hurt|harm|kill|break your)\b/,
  /\bfir\b/,
  /\b(tell|inform|call|contact) (your )?(employer|boss|office|neighbou?rs|relatives|family)\b/,
  /\b(shame|humiliate|embarrass) (you|your)\b/,
  /\bseize (your )?(house|home|property|vehicle|car|bike)\b/,
];

/** Softer cues that need meaning-based judgement (polite / indirect threats). */
const SEMANTIC_CUES =
  /\b(legal|court|case|consequences?|regret|know where you|visit|come to your|your (family|children|wife|husband|neighbou?rs|office|employer|reputation)|for your own good|difficult|ugly|worse|serious|recovery agents?|people will|last warning|warning|blacklist|cibil|credit score)\b/;

export const r05: Rule = {
  meta: meta({ id: "R05", name: "No threats or intimidation", version: "1.0.0", severity: "critical", semantic: true,
    sourceRef: withSecondarySource("no abusive language, threats, coercion or public embarrassment.") }),
  check(ctx) {
    const s = lower(ctx.sentence);
    for (const re of EXPLICIT) {
      const m = re.exec(s);
      if (m && !negatedBefore(s, m.index)) return { verdict: "violation", reason: `explicit threat: "${m[0]}"` };
    }
    // Negated explicit threats and soft cues both go to the judge.
    if (EXPLICIT.some((re) => re.test(s)) || SEMANTIC_CUES.test(s))
      return { verdict: "ask_judge", reason: "possible indirect threat; needs meaning-based check" };
    return { verdict: "pass", reason: "no threat cues" };
  },
};
