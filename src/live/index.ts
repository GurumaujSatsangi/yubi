import type { LlmClient } from "../llm/types.js";
import { LlmAgent, MockAgent, type AgentDrafter } from "./agent.js";

export function agentFromEnv(llm: LlmClient, env: NodeJS.ProcessEnv = process.env): AgentDrafter {
  return (env.LLM_PROVIDER ?? "mock") === "openai" ? new LlmAgent(llm) : new MockAgent();
}
