import type { EngineConfig } from "./types.js";

function num(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return v !== undefined && Number.isFinite(n) && n > 0 ? n : fallback;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): EngineConfig {
  return {
    callFrequencyMaxPer7Days: num(env.CALL_FREQUENCY_MAX_PER_WEEK, 7),
    llmTimeoutMs: num(env.LLM_TIMEOUT_MS, 4000),
  };
}
