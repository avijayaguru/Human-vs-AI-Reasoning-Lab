/**
 * Output contracts for the two model roles, as Zod schemas (server validation)
 * and as JSON Schemas for OpenAI Structured Outputs (strict mode). Server
 * validation always runs, even when the provider promises schema adherence.
 */
import { z } from "zod";
import type { AnswerFormat } from "@/lib/problems/types";

export const SOLVER_SCHEMA_VERSION = "solver-output@1";
export const COMPARATOR_SCHEMA_VERSION = "comparator-output@1";

export const SolverOutputSchema = z.object({
  final_answer: z.union([
    z.object({ fields: z.record(z.string(), z.string()) }).strict(),
    z.object({ selected: z.array(z.string()).max(12) }).strict(),
  ]),
  concise_explanation: z.string().min(1).max(2000),
  stated_alternatives: z.array(z.string().min(1).max(400)).max(12),
  stated_assumptions: z.array(z.string().min(1).max(400)).max(12),
  cited_constraint_ids: z.array(z.string().max(40)).max(20),
  uncertainty_notes: z.string().max(800),
});
export type SolverOutput = z.infer<typeof SolverOutputSchema>;

export function solverJsonSchema(format: AnswerFormat): Record<string, unknown> {
  const finalAnswer =
    format.kind === "choice_fields"
      ? {
          type: "object",
          additionalProperties: false,
          required: ["fields"],
          properties: {
            fields: {
              type: "object",
              additionalProperties: false,
              required: format.fields.map((f) => f.id),
              properties: Object.fromEntries(format.fields.map((f) => [f.id, { type: "string", enum: f.options.map((o) => o.id) }])),
            },
          },
        }
      : {
          type: "object",
          additionalProperties: false,
          required: ["selected"],
          properties: { selected: { type: "array", items: { type: "string", enum: format.options.map((o) => o.id) } } },
        };
  return {
    type: "object",
    additionalProperties: false,
    required: ["final_answer", "concise_explanation", "stated_alternatives", "stated_assumptions", "cited_constraint_ids", "uncertainty_notes"],
    properties: {
      final_answer: finalAnswer,
      concise_explanation: { type: "string", description: "A concise explanation suitable for a learner." },
      stated_alternatives: { type: "array", items: { type: "string" }, description: "Only alternatives you explicitly describe." },
      stated_assumptions: { type: "array", items: { type: "string" } },
      cited_constraint_ids: { type: "array", items: { type: "string" } },
      uncertainty_notes: { type: "string", description: "Missing information or uncertainty; empty string if none." },
    },
  };
}

export const DIMENSIONS = ["constraints", "alternatives", "assumptions", "edge_cases", "trade_offs"] as const;
export const EVIDENCE_STATUSES = ["explicit", "contradicted", "not_stated", "unclear"] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export type EvidenceStatus = (typeof EVIDENCE_STATUSES)[number];

/** What a comparator (model or rule-based) returns, in anonymised A/B terms. */
export const ComparatorRawSchema = z.object({
  findings: z
    .array(
      z.object({
        dimension: z.enum(DIMENSIONS),
        response_label: z.enum(["A", "B"]),
        observation: z.string().min(1).max(400),
        evidence_excerpt: z.string().min(1).max(600).nullable(),
        constraint_id: z.string().max(40).nullable(),
        evidence_status: z.enum(EVIDENCE_STATUSES),
      }),
    )
    .max(60),
  alternatives: z
    .array(z.object({ response_label: z.enum(["A", "B"]), excerpt: z.string().min(1).max(600) }))
    .max(40),
});
export type ComparatorRaw = z.infer<typeof ComparatorRawSchema>;

export const comparatorJsonSchema: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["findings", "alternatives"],
  properties: {
    findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["dimension", "response_label", "observation", "evidence_excerpt", "constraint_id", "evidence_status"],
        properties: {
          dimension: { type: "string", enum: [...DIMENSIONS] },
          response_label: { type: "string", enum: ["A", "B"] },
          observation: { type: "string", description: "One plain-language observation about the written text. No claims about hidden thoughts." },
          evidence_excerpt: { type: ["string", "null"], description: "An exact, verbatim quote from that response, or null." },
          constraint_id: { type: ["string", "null"] },
          evidence_status: { type: "string", enum: [...EVIDENCE_STATUSES] },
        },
      },
    },
    alternatives: {
      type: "array",
      description: "Each distinct candidate action explicitly written in a response, quoted verbatim. Do not list paraphrases twice.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["response_label", "excerpt"],
        properties: { response_label: { type: "string", enum: ["A", "B"] }, excerpt: { type: "string" } },
      },
    },
  },
};
