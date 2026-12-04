/**
 * Split text into sentences on . ! ? and the Devanagari danda (।).
 * Does NOT split after common abbreviations ("Rs.", "Mr.", "Dr.") or inside numbers ("12.50").
 */
const ABBREVIATIONS = new Set(["rs", "mr", "mrs", "ms", "dr", "no", "st", "approx", "a/c", "inr"]);

export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let current = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    current += ch;
    if (ch !== "." && ch !== "!" && ch !== "?" && ch !== "।") continue;

    const next = text[i + 1];
    // keep going while punctuation repeats ("?!", "...")
    if (next !== undefined && /[.!?।]/.test(next)) continue;
    // decimal point inside a number: 12.50
    if (ch === "." && next !== undefined && /\d/.test(next)) continue;
    // must be followed by whitespace or end of text
    if (next !== undefined && !/\s/.test(next)) continue;
    if (ch === ".") {
      const lastWord = current.slice(0, -1).trim().split(/\s+/).pop() ?? "";
      if (ABBREVIATIONS.has(lastWord.toLowerCase())) continue;
    }
    const s = current.trim();
    if (s) out.push(s);
    current = "";
  }
  const rest = current.trim();
  if (rest) out.push(rest);
  return out;
}
