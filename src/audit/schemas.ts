import { z } from "zod";
import { BorrowerSchema, CallMetaSchema, HistoryEntrySchema, TurnSchema } from "../types.js";

/** One submitted transcript. The borrower record may be inline or already stored via POST /borrowers. */
export const CallSubmissionSchema = z.object({
  meta: CallMetaSchema,
  turns: z.array(TurnSchema).min(1).max(500),
  history: z.array(HistoryEntrySchema).max(200).optional(),
  borrower: BorrowerSchema.optional(),
});
export type CallSubmission = z.infer<typeof CallSubmissionSchema>;

export const MAX_BATCH = 1000;

export const ReviewSchema = z.object({
  /** confirm/reject a flag; missed/clean for a call that the engine passed (miss-rate sampling) */
  decision: z.enum(["confirm", "reject", "missed", "clean"]),
  ruleId: z.string().regex(/^R\d\d$/).optional(),
  reviewer: z.string().min(1).max(100),
  note: z.string().max(2000).optional(),
});
export type ReviewInput = z.infer<typeof ReviewSchema>;
