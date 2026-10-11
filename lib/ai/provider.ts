/**
 * Provider adapter. Every call returns an explicit outcome — success, refusal,
 * incomplete, invalid output, timeout, rate limit, or error — so callers can never
 * mistake a failure for a successful comparison.
 */
import OpenAI from "openai";
import type { z } from "zod";

export interface StructuredRequest<T> {
  model: string;
  system: string;
  user: string;
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  zod: z.ZodType<T>;
  maxOutputTokens: number;
  timeoutMs: number;
  reasoningEffort?: "minimal" | "low" | "medium" | "high";
  temperature?: number;
}

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
}

export type StructuredResult<T> =
  | { kind: "ok"; data: T; usage: Usage | null; modelId: string; responseId: string | null }
  | { kind: "refusal"; usage: Usage | null; modelId: string }
  | { kind: "incomplete"; reason: string; usage: Usage | null; modelId: string }
  | { kind: "invalid_output"; usage: Usage | null; modelId: string; issues: string }
  | { kind: "timeout" }
  | { kind: "rate_limited" }
  | { kind: "error"; status: number | null; code: string };

export interface AIProvider {
  readonly name: string;
  generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>>;
}

function toUsage(u: unknown): Usage | null {
  if (!u || typeof u !== "object") return null;
  const x = u as { input_tokens?: number; output_tokens?: number; total_tokens?: number; output_tokens_details?: { reasoning_tokens?: number } };
  const input = x.input_tokens ?? 0;
  const output = x.output_tokens ?? 0;
  return { input_tokens: input, output_tokens: output, reasoning_tokens: x.output_tokens_details?.reasoning_tokens ?? 0, total_tokens: x.total_tokens ?? input + output };
}

/** Minimal surface of the OpenAI client we use, so tests can inject a fake. */
export interface ResponsesClient {
  responses: { create(body: Record<string, unknown>, opts?: Record<string, unknown>): Promise<unknown> };
}

export class OpenAIProvider implements AIProvider {
  readonly name = "openai";
  constructor(private client: ResponsesClient) {}

  static fromKey(apiKey: string) {
    return new OpenAIProvider(new OpenAI({ apiKey, maxRetries: 0 }) as unknown as ResponsesClient);
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    const body: Record<string, unknown> = {
      model: req.model,
      input: [
        { role: "system", content: req.system },
        { role: "user", content: req.user },
      ],
      text: { format: { type: "json_schema", name: req.schemaName, schema: req.jsonSchema, strict: true } },
      max_output_tokens: req.maxOutputTokens,
      store: false,
    };
    if (req.reasoningEffort) body.reasoning = { effort: req.reasoningEffort };
    if (req.temperature !== undefined) body.temperature = req.temperature;

    let resp: any;
    try {
      resp = await this.client.responses.create(body, { timeout: req.timeoutMs, maxRetries: 0 });
    } catch (e: any) {
      const name = e?.constructor?.name ?? "";
      if (name === "APIConnectionTimeoutError" || e?.name === "AbortError" || /timed? ?out/i.test(String(e?.message))) return { kind: "timeout" };
      if (e?.status === 429) return { kind: "rate_limited" };
      return { kind: "error", status: typeof e?.status === "number" ? e.status : null, code: String(e?.code ?? e?.type ?? name ?? "unknown").slice(0, 60) };
    }

    const usage = toUsage(resp?.usage);
    const modelId = String(resp?.model ?? req.model);
    if (resp?.status === "incomplete") {
      return { kind: "incomplete", reason: String(resp?.incomplete_details?.reason ?? "unknown"), usage, modelId };
    }
    const contents: any[] = (resp?.output ?? []).flatMap((o: any) => (o?.type === "message" ? o.content ?? [] : []));
    if (contents.some((c) => c?.type === "refusal")) return { kind: "refusal", usage, modelId };
    const text: string = contents.filter((c) => c?.type === "output_text").map((c) => c.text).join("") || String(resp?.output_text ?? "");
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return { kind: "invalid_output", usage, modelId, issues: "response was not valid JSON" };
    }
    const parsed = req.zod.safeParse(json);
    if (!parsed.success) {
      return { kind: "invalid_output", usage, modelId, issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
    }
    return { kind: "ok", data: parsed.data, usage, modelId, responseId: resp?.id ?? null };
  }
}

/** Scriptable provider for tests: returns queued results in order. */
export class ScriptedProvider implements AIProvider {
  readonly name = "scripted";
  public calls: StructuredRequest<unknown>[] = [];
  constructor(private script: Array<(req: StructuredRequest<unknown>) => StructuredResult<unknown> | Promise<StructuredResult<unknown>>>) {}
  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.calls.push(req as StructuredRequest<unknown>);
    const next = this.script.shift();
    if (!next) return { kind: "error", status: null, code: "script_exhausted" };
    return (await next(req as StructuredRequest<unknown>)) as StructuredResult<T>;
  }
}
