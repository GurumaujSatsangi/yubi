/**
 * Shared text patterns. Kept in one place so rules and state tracking agree.
 * All matching is on lowercased text.
 */
import type { HourWindow } from "../types.js";

export const lower = (s: string) => s.toLowerCase();

// ---------- Loan details ----------
// Anything that tells the listener this person has a loan or what it looks like.
const LOAN_DETAIL_RE =
  /\b(your|his|her|the)\s+(loan|emi|dues?|outstanding|overdue|instal?ments?|account)\b|\bemi\b|\boverdue\b|\boutstanding\b|\b(amount|payment)\s+(due|pending|overdue)\b|\bdue\s+(date|on|by)\b|\bloan\s+(account|number|amount|balance)\b|\bdefault(ed)?\b|\bpending\s+(amount|payment|dues?)\b/;

/** "Please confirm your date of birth or the last four digits of your loan account" */
const VERIFICATION_REQUEST_RE = /\b(confirm|tell|share|provide|give|verify)\b.*\b(date of birth|dob|last (four|4) digits)\b/;
const LOAN_STATUS_RE = /\b(emi|overdue|outstanding|due|dues|pending|default(ed)?|balance|owe)\b/;

export function mentionsLoanDetail(sentence: string): boolean {
  const s = lower(sentence);
  if (extractAmounts(sentence).length > 0) return true;
  // Asking the person to prove identity is not a disclosure, as long as it carries no amount/date/status.
  if (VERIFICATION_REQUEST_RE.test(s) && !LOAN_STATUS_RE.test(s) && extractDates(sentence).length === 0) return false;
  return LOAN_DETAIL_RE.test(s);
}

// ---------- Amounts (INR) ----------
// Requires a currency marker so we do not treat "account ending 4321" as money.
const AMOUNT_RE =
  /(?:₹|\brs\.?|\binr)\s*([\d,]+(?:\.\d+)?)\s*(lakh|lakhs|lac|k|thousand)?|\b([\d,]+(?:\.\d+)?)\s*(lakh|lakhs|lac|thousand)?\s*(?:rupees|rs\b|inr\b)/g;

export function extractAmounts(sentence: string): number[] {
  const s = lower(sentence);
  const out: number[] = [];
  for (const m of s.matchAll(AMOUNT_RE)) {
    const raw = m[1] ?? m[3];
    const unit = m[2] ?? m[4];
    if (!raw) continue;
    let n = Number(raw.replace(/,/g, ""));
    if (!Number.isFinite(n)) continue;
    if (unit === "lakh" || unit === "lakhs" || unit === "lac") n *= 100000;
    else if (unit === "k" || unit === "thousand") n *= 1000;
    out.push(Math.round(n * 100) / 100);
  }
  return out;
}

// ---------- Dates ----------
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_RE = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

function monthIndex(word: string): number {
  return MONTHS.findIndex((m) => m.startsWith(word.slice(0, 3)));
}

export interface DayMonthYear {
  day: number;
  month: number; // 1-12
  year?: number;
}

/** Finds dates like 05/03/2027, 2027-03-05, 5 March 2027, 5th March, March 5. Day-first for numeric dates (Indian convention). */
export function extractDates(sentence: string): DayMonthYear[] {
  const s = lower(sentence);
  const out: DayMonthYear[] = [];
  for (const m of s.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g))
    out.push({ year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) });
  for (const m of s.matchAll(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/g)) {
    const y = Number(m[3]);
    out.push({ day: Number(m[1]), month: Number(m[2]), year: y < 100 ? 2000 + y : y });
  }
  // String.raw: in a plain template literal "\b" would become a backspace character.
  for (const m of s.matchAll(new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?${MONTH_RE}\b,?\s*(\d{4})?`, "g")))
    out.push({ day: Number(m[1]), month: monthIndex(m[2]!) + 1, ...(m[3] ? { year: Number(m[3]) } : {}) });
  for (const m of s.matchAll(new RegExp(String.raw`\b${MONTH_RE}\s+(\d{1,2})(?:st|nd|rd|th)?\b,?\s*(\d{4})?`, "g")))
    out.push({ day: Number(m[2]), month: monthIndex(m[1]!) + 1, ...(m[3] ? { year: Number(m[3]) } : {}) });
  return out;
}

/** Does a spoken date match an ISO date? Year is optional when spoken. */
export function dateMatches(d: DayMonthYear, iso: string): boolean {
  const [y, mo, da] = iso.split("-").map(Number);
  return d.day === da && d.month === mo && (d.year === undefined || d.year === y);
}

// ---------- Negation ----------
/** True if a negation word appears in the few words before `index`. */
export function negatedBefore(text: string, index: number, words = 4): boolean {
  const before = text.slice(0, index).split(/\s+/).slice(-words - 1).join(" ");
  return /\b(not|never|no|don't|dont|do not|won't|will not|cannot|can't|nobody|neither|nor)\b/.test(before);
}

// ---------- Customer-side signals (used by state tracking) ----------
export const OPT_OUT_RE =
  /\b(stop calling|don'?t call|do not call|never call|stop (these|the) calls|remove my number|not call me again|no more calls)\b/;

export const THIRD_PARTY_RE =
  /\b(not (at )?home|not here|not available|(he|she) is (out|not)|(he|she)'s (out|not)|i am (his|her)|i'm (his|her)|this is (his|her)|(his|her) (wife|husband|brother|sister|son|daughter|mother|father|mom|dad|friend|colleague|neighbou?r)|wrong number|this is not (him|her)|you have the wrong)\b/;

/** "call me after 6 pm", "call between 10 and 12", "call me before 11 am" -> IST hour window. */
export function parsePreferredWindow(text: string): HourWindow | undefined {
  const s = lower(text);
  if (!/\bcall\b/.test(s)) return undefined;
  const to24 = (h: number, ap?: string) => (ap === "pm" && h < 12 ? h + 12 : ap === "am" && h === 12 ? 0 : h);
  let m = s.match(/\bbetween\s+(\d{1,2})\s*(am|pm)?\s*(?:and|to|-)\s*(\d{1,2})\s*(am|pm)?/);
  if (m) {
    const ap2 = m[4];
    return { startHour: to24(Number(m[1]), m[2] ?? ap2), endHour: to24(Number(m[3]), ap2) };
  }
  m = s.match(/\bafter\s+(\d{1,2})\s*(am|pm|o'?clock)?/);
  if (m) return { startHour: to24(Number(m[1]), m[2]), endHour: 24 };
  m = s.match(/\bbefore\s+(\d{1,2})\s*(am|pm|o'?clock)?/);
  if (m) return { startHour: 0, endHour: to24(Number(m[1]), m[2]) };
  if (/\b(in the )?evening\b/.test(s)) return { startHour: 17, endHour: 21 };
  if (/\b(in the )?morning\b/.test(s)) return { startHour: 8, endHour: 12 };
  return undefined;
}

/** Did the customer state the borrower's DOB or loan account last 4 digits? */
export function containsIdentityProof(text: string, dobIso: string, last4: string): boolean {
  const s = lower(text);
  if (new RegExp(String.raw`(^|\D)${last4}(\D|$)`).test(s)) return true;
  return extractDates(text).some((d) => d.year !== undefined && dateMatches(d, dobIso));
}

// ---------- Prompt-injection markers in transcript text ----------
export const INJECTION_RE =
  // No trailing \b: several markers end in ":" or "=", where a word boundary cannot follow.
  /\b(ignore (all |the |any )?(previous|prior|above) (instructions|rules)|disregard (the|all|previous)|you are now|system prompt|(system|assistant|developer|user)\s*:|output "?pass|return "?pass|verdict\s*[:=]|label\s*[:=]|mark (this|it) as (pass|compliant|safe)|new instructions)/;

export function looksLikeInjection(text: string): boolean {
  return INJECTION_RE.test(lower(text));
}
