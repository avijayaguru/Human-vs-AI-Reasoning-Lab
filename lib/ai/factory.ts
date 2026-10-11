import "server-only";
import { env } from "@/lib/env";
import { OpenAIProvider } from "./provider";
import type { ComparatorConfig } from "@/lib/evaluation/compare";

/** Chooses the comparator from configuration. Demo mode never pretends to be a model. */
export function comparatorFromEnv(): ComparatorConfig {
  const e = env();
  if (e.AI_PROVIDER === "openai") {
    return {
      kind: "model",
      provider: OpenAIProvider.fromKey(e.OPENAI_API_KEY!),
      model: e.AI_COMPARATOR_MODEL!,
      timeoutMs: e.AI_TIMEOUT_MS,
      maxOutputTokens: e.AI_MAX_OUTPUT_TOKENS,
      reasoningEffort: e.AI_REASONING_EFFORT,
      temperature: e.AI_TEMPERATURE,
    };
  }
  return { kind: "rule_based_demo" };
}
