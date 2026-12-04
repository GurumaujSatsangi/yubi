import { performance } from "node:perf_hooks";
import { evaluateTurn, type EngineDeps, type TurnInput } from "../engine/engine.js";
import type { SentenceVerdict } from "../types.js";

/**
 * Text that the firewall approved. The brand makes it impossible (at compile time) to pass
 * a plain string to the speech channel: the only way to get an Approved value is approve().
 */
declare const approvedBrand: unique symbol;
export type Approved = { readonly text: string; readonly [approvedBrand]: true };

export interface FirewallResult {
  verdicts: SentenceVerdict[];
  /** set only if EVERY sentence was allowed */
  approved?: Approved;
  ms: number;
}

/** Checks every sentence of a candidate utterance. All allowed -> Approved; anything else -> nothing. */
export async function approve(input: TurnInput, deps: EngineDeps): Promise<FirewallResult> {
  const t0 = performance.now();
  const verdicts = await evaluateTurn(input, deps);
  const ms = Math.round((performance.now() - t0) * 100) / 100;
  const ok = verdicts.length > 0 && verdicts.every((v) => v.decision === "allow");
  return ok ? { verdicts, approved: { text: input.turnText } as Approved, ms } : { verdicts, ms };
}
