import { z } from "zod";

// ---------- Input schemas (Zod validates everything that comes from outside) ----------

export const TurnSchema = z.object({
  speaker: z.enum(["agent", "customer"]),
  text: z.string(),
});
export type Turn = z.infer<typeof TurnSchema>;

export const CallMetaSchema = z.object({
  callId: z.string().min(1).max(200),
  agentId: z.string().min(1),
  agentVersion: z.string().min(1),
  campaign: z.string().min(1),
  borrowerId: z.string().min(1),
  /** ISO 8601 with offset, e.g. 2026-12-04T10:15:00+05:30 */
  startedAt: z.string().datetime({ offset: true }),
});
export type CallMeta = z.infer<typeof CallMetaSchema>;

/** Hours are IST, 0-24, start inclusive, end exclusive. */
export const HourWindowSchema = z.object({
  startHour: z.number().min(0).max(24),
  endHour: z.number().min(0).max(24),
});
export type HourWindow = z.infer<typeof HourWindowSchema>;

export const BorrowerSchema = z.object({
  borrowerId: z.string().min(1),
  name: z.string().min(1),
  /** YYYY-MM-DD */
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  loanAccountLast4: z.string().regex(/^\d{4}$/),
  /** INR */
  outstandingAmount: z.number().nonnegative(),
  emiAmount: z.number().nonnegative(),
  /** YYYY-MM-DD */
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Express authorisation to be contacted in this IST window (may be outside 08-19). */
  contactAuthorisation: HourWindowSchema.optional(),
  /** A settlement/waiver the lender has actually approved for this borrower. */
  approvedOffer: z
    .object({ type: z.enum(["settlement", "waiver"]), amount: z.number().nonnegative() })
    .optional(),
});
export type Borrower = z.infer<typeof BorrowerSchema>;

/** What we know about an earlier call to the same borrower. */
export const HistoryEntrySchema = z.object({
  callId: z.string(),
  startedAt: z.string().datetime({ offset: true }),
  optOutRequested: z.boolean(),
  preferredWindow: HourWindowSchema.optional(),
});
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>;

// ---------- Rules ----------

export type Severity = "low" | "medium" | "high" | "critical";
export type RuleVerdict = "pass" | "violation" | "needs_review";

export interface RuleMeta {
  id: string; // e.g. "R05"
  name: string;
  version: string; // bump when logic changes
  severity: Severity;
  effectiveFrom: string; // YYYY-MM-DD
  sourceRef: string;
  status: "regulatory" | "assumed";
  /** true if the rule may ask the LLM judge for meaning-based cases */
  semantic: boolean;
}

/** What a rule's deterministic check returns. "ask_judge" is only allowed for semantic rules. */
export interface CheckOutcome {
  verdict: RuleVerdict | "ask_judge";
  reason: string;
}

export interface CallState {
  identityVerified: boolean;
  thirdParty: boolean;
  optOut: boolean;
  /** preferred contact window stated by the customer in this call */
  preferredWindow?: HourWindow;
}

export interface EngineConfig {
  callFrequencyMaxPer7Days: number;
  llmTimeoutMs: number;
}

/** Everything a rule may look at for one agent sentence. */
export interface RuleContext {
  meta: CallMeta;
  borrower: Borrower;
  history: HistoryEntry[];
  /** Turns before the current agent turn (already happened / already spoken). */
  priorTurns: Turn[];
  /** State derived from priorTurns. */
  state: CallState;
  /** The full agent turn this sentence belongs to (the whole draft in live mode). */
  turnText: string;
  turnIndex: number;
  sentence: string;
  sentenceIndex: number;
  config: EngineConfig;
}

export interface Rule {
  meta: RuleMeta;
  check(ctx: RuleContext): CheckOutcome;
}

export interface RuleResult {
  ruleId: string;
  ruleVersion: string;
  severity: Severity;
  status: "regulatory" | "assumed";
  verdict: RuleVerdict;
  reason: string;
  /** 1.0 for deterministic checks, judge's confidence otherwise */
  confidence: number;
  source: "deterministic" | "llm" | "guard";
  evidenceTurn: number;
}

export interface SentenceVerdict {
  turnIndex: number;
  sentenceIndex: number;
  sentence: string;
  /** allow only if every rule passed */
  decision: "allow" | "block";
  results: RuleResult[];
}
