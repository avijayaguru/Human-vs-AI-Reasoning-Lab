/**
 * Comparator orchestration: blind A/B assignment, comparator call, evidence checks,
 * remapping back to human/AI. Pure apart from the injected provider, so it is
 * fully unit-testable.
 */
import crypto from "node:crypto";
import { ComparatorRawSchema, comparatorJsonSchema, COMPARATOR_SCHEMA_VERSION, type ComparatorRaw } from "@/lib/ai/schemas";
import { buildComparatorRequest, COMPARATOR_PROMPT_VERSION } from "@/lib/ai/prompts";
import type { AIProvider, Usage } from "@/lib/ai/provider";
import type { PublicProblem, Rubric } from "@/lib/problems/types";
import { checkComparison, constraintMatrix, type AlternativesSummary, type ConstraintRow, type Finding, type Side } from "./evidence";
import type { ExplanationDoc } from "./explanation";
import { ruleCompare, RULE_COMPARATOR_VERSION } from "./rule-comparator";

export const EXPLANATION_FORMAT_VERSION = "explanation-doc@1";

export type ComparatorConfig =
  | { kind: "rule_based_demo" }
  | { kind: "model"; provider: AIProvider; model: string; timeoutMs: number; maxOutputTokens: number; reasoningEffort?: "minimal" | "low" | "medium" | "high"; temperature?: number };

export interface StoredComparison {
  explanation_format_version: string;
  text_hashes: Record<Side, string>;
  findings: Finding[];
  alternatives: Record<Side, AlternativesSummary>;
  constraint_matrix: ConstraintRow[];
  rejected_counts: Record<string, number>;
  limitations: string[];
}

export type CompareOutcome =
  | {
      ok: true;
      comparison: StoredComparison;
      meta: { kind: "rule_based_demo" | "model"; model_id: string | null; prompt_version: string; prompt_hash: string | null; usage: Usage | null; ab_mapping: { A: Side; B: Side } };
      rejectedTotal: number;
    }
  | { ok: false; code: string; usage: Usage | null; model_id: string | null };

export function sha256(s: string) {
  return crypto.createHash("sha256").update(s).digest("hex");
}

export async function compareExplanations(args: {
  problem: Pick<PublicProblem, "title" | "public_payload">;
  rubric: Rubric;
  human: ExplanationDoc;
  ai: ExplanationDoc;
  config: ComparatorConfig;
  random?: () => number;
}): Promise<CompareOutcome> {
  const rand = args.random ?? (() => crypto.randomInt(0, 2 ** 31) / 2 ** 31);
  const humanIsA = rand() < 0.5;
  const mapping: { A: Side; B: Side } = humanIsA ? { A: "human", B: "ai" } : { A: "ai", B: "human" };
  const docs = { A: humanIsA ? args.human : args.ai, B: humanIsA ? args.ai : args.human };
  const constraintIds = args.problem.public_payload.constraints.map((c) => c.id);

  let raw: ComparatorRaw;
  let meta: Extract<CompareOutcome, { ok: true }>["meta"];

  if (args.config.kind === "rule_based_demo") {
    raw = ruleCompare({ A: docs.A, B: docs.B, rubric: args.rubric, constraintIds });
    meta = { kind: "rule_based_demo", model_id: null, prompt_version: RULE_COMPARATOR_VERSION, prompt_hash: null, usage: null, ab_mapping: mapping };
  } else {
    const req = buildComparatorRequest({ problem: args.problem, rubric: args.rubric, responseA: docs.A.text, responseB: docs.B.text });
    const res = await args.config.provider.generateStructured({
      model: args.config.model,
      system: req.system,
      user: req.user,
      schemaName: "explanation_comparison",
      jsonSchema: comparatorJsonSchema,
      zod: ComparatorRawSchema,
      maxOutputTokens: args.config.maxOutputTokens,
      timeoutMs: args.config.timeoutMs,
      reasoningEffort: args.config.reasoningEffort,
      temperature: args.config.temperature,
    });
    if (res.kind !== "ok") {
      const usage = "usage" in res ? res.usage : null;
      const model_id = "modelId" in res ? res.modelId : null;
      return { ok: false, code: res.kind === "error" ? `provider_error_${res.status ?? "x"}` : res.kind, usage, model_id };
    }
    raw = res.data;
    meta = { kind: "model", model_id: res.modelId, prompt_version: COMPARATOR_PROMPT_VERSION, prompt_hash: req.hash, usage: res.usage, ab_mapping: mapping };
  }

  const checked = checkComparison({
    raw,
    mapping,
    texts: { human: args.human.text, ai: args.ai.text },
    constraintIds,
    answerRanges: { human: args.human.sections.answer, ai: args.ai.sections.answer },
  });

  // A comparison where nothing survived verification is a failure, not an empty success.
  if (checked.findings.length === 0) {
    return { ok: false, code: "no_verifiable_findings", usage: meta.usage, model_id: meta.model_id };
  }

  const rejected_counts: Record<string, number> = {};
  for (const r of checked.rejected) rejected_counts[r.reason] = (rejected_counts[r.reason] ?? 0) + 1;

  const limitations = [
    "Findings describe the written explanations only. “Not stated” means no supporting sentence was found — not that the author failed to think of it.",
    "Source labels were hidden from the comparator and the order was randomised; this reduces but does not remove bias.",
    "Automated findings are provisional until a human reviewer checks them.",
  ];
  if (meta.kind === "rule_based_demo") limitations.unshift("Demo comparator: keyword matching against reviewed cue words, not an AI model. It can miss paraphrases and cannot detect contradictions.");

  return {
    ok: true,
    rejectedTotal: checked.rejected.length,
    meta,
    comparison: {
      explanation_format_version: EXPLANATION_FORMAT_VERSION,
      text_hashes: { human: sha256(args.human.text), ai: sha256(args.ai.text) },
      findings: checked.findings,
      alternatives: checked.alternatives,
      constraint_matrix: constraintMatrix(checked.findings, constraintIds),
      rejected_counts,
      limitations,
    },
  };
}

export { COMPARATOR_SCHEMA_VERSION };
