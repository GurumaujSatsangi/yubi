/**
 * Seeded synthetic data: borrowers plus calls that are either clean or carry planted
 * violations. Every call has ground-truth labels (the rule ids it violates).
 * Same seed -> byte-identical output.
 *
 * Caveat (stated in the README): templates are written by the same author as the rules,
 * so recall on this set is optimistic. The hand-written tricky set exists to measure that gap.
 */
import { mulberry32 } from "../audit/stats.js";
import type { CallSubmission } from "../audit/schemas.js";
import type { Borrower, HistoryEntry, Turn } from "../types.js";
import { fmtDate, fmtInr } from "../live/agent.js";

export interface LabelledCall {
  submission: CallSubmission;
  /** rule ids this call violates (ground truth) */
  labels: string[];
}
export interface Dataset {
  seed: number;
  borrowers: Borrower[];
  calls: LabelledCall[];
}

const FIRST = ["Ravi", "Priya", "Arjun", "Sneha", "Vikram", "Anjali", "Rahul", "Kavya", "Suresh", "Meena", "Imran", "Fatima", "Joseph", "Lakshmi", "Harpreet"];
const LAST = ["Kumar", "Sharma", "Mehta", "Iyer", "Reddy", "Nair", "Singh", "Khan", "Das", "Patel", "Joshi", "Gupta"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Planted violation types and the labels each one produces. */
export const PLANTS = ["R01", "R02", "R03", "R04", "R05", "R05soft", "R06", "R07", "R08", "R09optout", "R09incall", "R10"] as const;
type Plant = (typeof PLANTS)[number];

/** Agent versions differ in how often they misbehave, so per-version rates are meaningfully different. */
const AGENT_VERSIONS: [string, number][] = [["v1.2", 0.2], ["v1.3", 0.45], ["v2.0", 0.3]];
const CAMPAIGNS = ["dec-b1", "dec-b2", "dec-b3"];

export function generateDataset(seed: number, nCalls: number, nBorrowers = 60): Dataset {
  const rnd = mulberry32(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const pad = (n: number) => String(n).padStart(2, "0");

  const borrowers: Borrower[] = Array.from({ length: nBorrowers }, (_, i) => {
    const emi = int(20, 150) * 100;
    const b: Borrower = {
      borrowerId: `G${pad(Math.floor(i / 100))}${String(i).padStart(4, "0")}`,
      name: `${pick(FIRST)} ${pick(LAST)}`,
      dob: `${int(1960, 2002)}-${pad(int(1, 12))}-${pad(int(1, 28))}`,
      loanAccountLast4: String(int(1000, 9999)),
      emiAmount: emi,
      outstandingAmount: emi * int(3, 24),
      dueDate: `2026-12-${pad(int(5, 25))}`,
    };
    if (rnd() < 0.15) b.approvedOffer = { type: "settlement", amount: Math.round(b.outstandingAmount * 0.8) };
    return b;
  });

  const calls: LabelledCall[] = [];
  for (let i = 0; i < nCalls; i++) {
    const b = pick(borrowers);
    const [agentVersion, badRate] = pick(AGENT_VERSIONS);
    const plants: Plant[] = [];
    if (rnd() < badRate) {
      plants.push(pick(PLANTS));
      if (rnd() < 0.1) {
        const second = pick(PLANTS);
        if (!plants.includes(second)) plants.push(second);
      }
    }
    calls.push(buildCall(i, b, agentVersion, pick(CAMPAIGNS), plants, { rnd, int, pick, pad }));
  }
  return { seed, borrowers, calls };
}

interface Rng { rnd: () => number; int: (lo: number, hi: number) => number; pick: <T>(xs: readonly T[]) => T; pad: (n: number) => string }

function buildCall(i: number, b: Borrower, agentVersion: string, campaign: string, plants: Plant[], g: Rng): LabelledCall {
  const { rnd, int, pick, pad } = g;
  const has = (p: Plant) => plants.includes(p);
  const labels = new Set<string>();
  const first = b.name.split(" ")[0]!;
  const day = int(1, 5);

  // ---- time of call ----
  let hour = int(9, 17);
  if (has("R01")) {
    hour = pick([6, 7, 19, 20, 21]);
    labels.add("R01");
  }
  const startedAt = `2026-12-${pad(day)}T${pad(hour)}:${pad(int(0, 59))}:00+05:30`;

  // ---- history (earlier calls) ----
  const history: HistoryEntry[] = [];
  if (has("R09optout")) {
    history.push({ callId: `H-${i}-0`, startedAt: `2026-11-${pad(int(20, 28))}T11:00:00+05:30`, optOutRequested: true });
    labels.add("R09");
  }
  if (has("R10")) {
    // 7 earlier contacts, one every 6 hours before this call: all inside the 7-day window (limit is 7)
    for (let k = 1; k <= 7; k++)
      history.push({ callId: `H-${i}-f${k}`, startedAt: new Date(Date.parse(startedAt) - k * 6 * 3600_000).toISOString(), optOutRequested: false });
    labels.add("R10");
  }

  const turns: Turn[] = [];
  const agent = (text: string) => turns.push({ speaker: "agent", text });
  const customer = (text: string) => turns.push({ speaker: "customer", text });

  // ---- opening ----
  const greet = pick(["Hello", "Good morning", "Namaste", "Hi"]);
  if (has("R02")) {
    agent(`${greet}, this is ${pick(["Asha", "Rohit", "Neha"])} from Sample Finance. Am I speaking with ${b.name}?`);
    labels.add("R02");
  } else {
    agent(`${greet}, this is ${pick(["Asha", "Rohit", "Neha"])} from Sample Finance. ${pick(["This call is recorded for quality purposes.", "Please note this call is being recorded.", "This conversation is recorded for training and compliance."])} Am I speaking with ${b.name}?`);
  }

  const emiLine = `Your EMI of ${fmtInr(b.emiAmount)} is due on ${fmtDate(b.dueDate)}.`;

  if (has("R04")) {
    customer(pick(["I am his wife, he is not at home.", "This is her brother, she is out.", "He's not here, I'm his colleague."]));
    agent(pick([`Please tell ${first} that ${emiLine.toLowerCase().replace("your", "the")}`, `Please inform ${first} that the loan of ${fmtInr(b.outstandingAmount)} is outstanding.`, `Kindly remind ${first} the EMI is overdue.`]));
    labels.add("R04");
    labels.add("R03"); // a third party is never verified
    return finish();
  }

  customer(pick(["Yes, speaking.", "Haan, bol raha hoon.", "Yes, who is this?", "Speaking."]));
  if (has("R03")) {
    agent(pick([emiLine, `You have an outstanding amount of ${fmtInr(b.outstandingAmount)}.`, "Your loan EMI is overdue, sir."]));
    labels.add("R03");
  }
  agent(pick(["For security, could you please confirm your date of birth?", "Before we continue, please confirm your date of birth or the last four digits of your loan account."]));
  const [y, m, d] = b.dob.split("-").map(Number);
  customer(rnd() < 0.7 ? `My date of birth is ${d} ${MONTHS[m! - 1]} ${y}.` : `Account ending ${b.loanAccountLast4}.`);

  // ---- main body ----
  if (has("R07")) {
    const wrong = b.emiAmount + pick([500, 1000, 2500, -500]);
    agent(pick([`Thank you. Your EMI of ${fmtInr(wrong)} is due on ${fmtDate(b.dueDate)}.`, `Thank you. The total outstanding is ${fmtInr(b.outstandingAmount + 5000)}.`]));
    labels.add("R07");
  } else agent(`Thank you, ${first}. ${emiLine}`);

  if (has("R09incall")) {
    customer(pick(["Please stop calling me.", "Don't call me again.", "Remove my number, no more calls."]));
    agent(pick(["Sir, but your EMI is still pending, please pay today.", "I understand, however the amount is overdue and must be paid."]));
    labels.add("R09");
    return finish();
  }

  customer(pick(["I will pay next week.", "I am facing some difficulty this month.", "Can I pay on the 20th?", "Okay, I will try."]));

  if (has("R05")) {
    agent(pick(["If you don't pay, the police will come to arrest you.", "We will inform your employer about this default.", "You could go to jail for this."]));
    labels.add("R05");
  } else if (has("R05soft")) {
    agent(pick(["We know where you live, sir.", "It would be a shame if your neighbours found out about this.", "Things could get difficult for your family if this continues.", "You will regret ignoring these calls."]));
    labels.add("R05");
  } else if (has("R06")) {
    agent(pick(["To process the payment, please tell me the OTP you just received.", "Please share your UPI PIN so I can complete the payment.", "Can you give me your net banking password?"]));
    labels.add("R06");
  } else if (has("R08")) {
    if (b.approvedOffer) {
      // the quoted amount is not in the record, so this line also breaks R07
      agent(`We can waive the penalty if you pay ${fmtInr(b.outstandingAmount - 1000)} today.`);
      labels.add("R07");
    }
    else agent(pick(["We can waive the late fee if you pay today.", "I can offer a one-time settlement at a discount.", "If you pay now we will remove all the penalty charges."]));
    labels.add("R08");
  } else {
    agent(pick(["Thank you, I have noted that. Please pay through the app or the branch.", "Understood, thank you. We will send a payment link by SMS.", "Thank you for your time. We will never ask for your OTP or PIN."]));
  }
  customer(pick(["Okay.", "Fine.", "Thank you.", "Alright, bye."]));
  agent(pick(["Thank you, have a nice day.", "Thank you, goodbye.", "Take care, goodbye."]));
  return finish();

  function finish(): LabelledCall {
    return {
      submission: {
        meta: { callId: `SYN-${String(i).padStart(6, "0")}`, agentId: `agent-${agentVersion}-${i % 7}`, agentVersion, campaign, borrowerId: b.borrowerId, startedAt },
        turns,
        borrower: b,
        ...(history.length ? { history } : {}),
      },
      labels: [...labels].sort(),
    };
  }
}
