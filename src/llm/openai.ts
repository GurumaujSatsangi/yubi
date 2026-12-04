import type { LlmClient, LlmRequest } from "./types.js";

/** Any OpenAI-compatible /chat/completions endpoint. Temperature 0 for repeatability. */
export class OpenAiCompatibleLlm implements LlmClient {
  readonly name: string;
  readonly isMock = false;
  constructor(private baseUrl: string, private apiKey: string, private model: string) {
    this.name = `openai-compatible:${model}`;
  }

  async complete(req: LlmRequest): Promise<string> {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      signal: req.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({
        model: this.model,
        temperature: 0,
        ...(req.json === false ? {} : { response_format: { type: "json_object" } }),
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.user },
        ],
      }),
    });
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new Error("LLM response had no message content");
    return content;
  }
}
