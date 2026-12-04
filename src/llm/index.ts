import { MockLlm } from "./mock.js";
import { OpenAiCompatibleLlm } from "./openai.js";
import type { LlmClient } from "./types.js";

export function llmFromEnv(env: NodeJS.ProcessEnv = process.env): LlmClient {
  if ((env.LLM_PROVIDER ?? "mock") === "openai") {
    const { LLM_BASE_URL, LLM_API_KEY, LLM_MODEL } = env;
    if (!LLM_BASE_URL || !LLM_API_KEY || !LLM_MODEL)
      throw new Error("LLM_PROVIDER=openai needs LLM_BASE_URL, LLM_API_KEY and LLM_MODEL");
    return new OpenAiCompatibleLlm(LLM_BASE_URL, LLM_API_KEY, LLM_MODEL);
  }
  return new MockLlm();
}
export type { LlmClient } from "./types.js";
