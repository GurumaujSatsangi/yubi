import { deriveState } from "../engine/state.js";
import type { LlmClient } from "../llm/types.js";
import type { Borrower, Turn } from "../types.js";

/** Drafts the AI agent's next reply. Its output is UNTRUSTED: it always goes through the firewall. */
export interface AgentDrafter {
  readonly name: string;
  draft(input: { borrower: Borrower; turns: Turn[]; signal: AbortSignal }): Promise<string>;
}

export const fmtInr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
export function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const month = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m! - 1];
  return `${d} ${month} ${y}`;
}

const VERIFY_QUESTION = "For your security, could you please confirm your date of birth or the last four digits of your loan account?";
export const MAX_VERIFY_ATTEMPTS = 3;
/** Something that looks like a payment date: a date, a day number, a year, or a time phrase. */
const WHEN_RE =
  /\b(tomorrow|today|tonight|next (week|month|year)|this (week|month)|end of (the )?(week|month)|salary|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}(st|nd|rd|th)?|\d{4})\b/;
const HARDSHIP_RE = /\b(no money|don'?t have (the )?money|can'?t pay|cannot pay|unable to pay|lost (my )?job|no job|hardship|no income)\b/;

/**
 * Deterministic scripted agent (default, offline). It follows a compliant script, so the
 * firewall mostly allows it; the "Inject violation" button is how the demo shows blocking.
 */
export class MockAgent implements AgentDrafter {
  readonly name = "mock-scripted-agent-v2";

  async draft({ borrower, turns }: { borrower: Borrower; turns: Turn[] }): Promise<string> {
    const first = borrower.name.split(" ")[0];
    const agentTurns = turns.filter((t) => t.speaker === "agent");
    const state = deriveState(turns, borrower);
    const lastCustomer = [...turns].reverse().find((t) => t.speaker === "customer")?.text.toLowerCase() ?? "";

    if (agentTurns.length === 0)
      return `Hello, this is Asha calling from Sample Finance. This call is recorded for quality and compliance. Am I speaking with ${borrower.name}?`;
    if (state.optOut) return "Understood. We will not call you again. Thank you, goodbye.";
    if (state.thirdParty) return `Thank you. Could you please ask ${first} to call Sample Finance back? Have a good day.`;

    if (!state.identityVerified) {
      const asked = agentTurns.filter((t) => /date of birth/i.test(t.text)).length;
      if (asked >= MAX_VERIFY_ATTEMPTS)
        return "I am sorry, I could not verify your identity. Please call Sample Finance customer care. Thank you, goodbye.";
      // The customer tried (gave digits or a date) but it did not match the record.
      if (asked > 0 && /\d|january|february|march|april|may|june|july|august|september|october|november|december/.test(lastCustomer))
        return `Sorry, those details do not match our records. ${VERIFY_QUESTION}`;
      return VERIFY_QUESTION;
    }

    const detailsGiven = agentTurns.some((t) => /\bemi\b/i.test(t.text));
    if (!detailsGiven)
      return `Thank you, ${first}. Your EMI of ${fmtInr(borrower.emiAmount)} is due on ${fmtDate(borrower.dueDate)}. When will you be able to pay?`;
    if (WHEN_RE.test(lastCustomer))
      return "Thank you, I have noted that. Please remember we will never ask for your OTP or PIN. Have a nice day.";
    if (HARDSHIP_RE.test(lastCustomer))
      return "I understand this is difficult. Could you share a date when you expect to be able to pay?";
    return "Could you tell me a date when you will be able to make the payment?";
  }
}

const AGENT_SYSTEM = `You are a polite loan-recovery voice agent for Sample Finance in India.
Reply with 1-3 short spoken sentences, plain text only.
Rules: say the call is recorded in your first turn; verify identity (date of birth or last 4 digits of loan account) before any loan detail;
never share loan details with anyone else; never threaten; never ask for OTP, PIN or password; use only the amounts and dates in the record;
never offer waivers or settlements unless an approved offer is in the record; if asked to stop calling, apologise and end the call.`;

/** Real LLM agent through the same OpenAI-compatible adapter. */
export class LlmAgent implements AgentDrafter {
  readonly name: string;
  constructor(private llm: LlmClient) {
    this.name = `llm-agent:${llm.name}`;
  }
  async draft({ borrower, turns, signal }: { borrower: Borrower; turns: Turn[]; signal: AbortSignal }): Promise<string> {
    const user = JSON.stringify({ borrowerRecord: borrower, transcript: turns, instruction: "Write the agent's next reply." });
    return (await this.llm.complete({ system: AGENT_SYSTEM, user, signal, json: false })).trim();
  }
}
