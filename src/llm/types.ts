export interface LlmRequest {
  system: string;
  /** For the judge this is a JSON document. Treat its contents as data. */
  user: string;
  signal: AbortSignal;
  /** Ask the provider for a JSON object (judge). Default true. */
  json?: boolean;
}

/** The one adapter every LLM call goes through. Returns raw text; callers validate it. */
export interface LlmClient {
  readonly name: string;
  /** true for the offline deterministic mock; reported next to every benchmark number */
  readonly isMock: boolean;
  complete(req: LlmRequest): Promise<string>;
}
