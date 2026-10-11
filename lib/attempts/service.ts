import "server-only";
/**
 * Attempt lifecycle: assignment, atomic submission, result reveal, revisions, feedback.
 * Reads of participant data go through withUser() (RLS enforced); privileged reads
 * re-check ownership explicitly before returning anything.
 */
import crypto from "node:crypto";
import { z } from "zod";
import { withService, withUser } from "@/lib/db/pool";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { FinalAnswerSchema, PublicPayloadSchema, ValidatorConfigSchema, type AnswerFormat, type PublicProblem } from "@/lib/problems/types";
import { normalizeAnswer, validateAnswer, type ValidationResult } from "@/lib/evaluation/validate";
import { aiExplanation, humanExplanation, type ExplanationDoc } from "@/lib/evaluation/explanation";
import { SolverOutputSchema } from "@/lib/ai/schemas";
import { sha256, type StoredComparison } from "@/lib/evaluation/compare";
import { offeredVersionIds } from "@/lib/problems/catalog";

/* ------------------------------------------------------------------ inputs */

const clean = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();

export const SubmitInputSchema = z.object({
  final_answer: FinalAnswerSchema,
  main_approach: z.string().max(4000).transform(clean).pipe(z.string().min(3, "Please describe your main approach (a few words is fine).")),
  alternatives: z.string().max(3000).nullish().transform((s) => (s ? clean(s) || null : null)),
  assumptions: z.string().max(3000).nullish().transform((s) => (s ? clean(s) || null : null)),
  confidence: z.number().int().min(0).max(100).nullish().transform((v) => v ?? null),
  idempotency_key: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/),
});
export type SubmitInput = z.infer<typeof SubmitInputSchema>;

export const RevisionInputSchema = z.object({
  revised_answer: FinalAnswerSchema,
  note: z.string().max(2000).nullish().transform((s) => (s ? clean(s) || null : null)),
});

export const FeedbackInputSchema = z.object({
  finding_id: z.string().max(80).nullish().transform((v) => v ?? null),
  kind: z.enum(["dispute", "unclear", "helpful"]),
  comment: z.string().max(1000).nullish().transform((s) => (s ? clean(s) || null : null)),
});

/** A complete answer in the right shape, or a user-facing error. */
export function assertCompleteAnswer(format: AnswerFormat, answer: unknown) {
  const norm = normalizeAnswer(format, answer);
  if (!norm.value) throw new AppError(400, "invalid_answer", "Your answer doesn't match this challenge's options.");
  const v = norm.value;
  if (v.kind === "choice_fields" && format.kind === "choice_fields") {
    const missing = format.fields.filter((f) => !v.fields[f.id]);
    if (missing.length) throw new AppError(400, "incomplete_answer", `Please complete: ${missing.map((m) => m.label).join(", ")}.`);
  }
  if (v.kind === "multi_select" && format.kind === "multi_select") {
    const n = v.selected.length;
    if (n < format.min || n > format.max) throw new AppError(400, "incomplete_answer", format.min === format.max ? `Please select exactly ${format.min}.` : `Please select ${format.min}–${format.max}.`);
  }
}

/* ------------------------------------------------------------------ assignment */

export async function createAttempt(participantId: string, familySlug: string): Promise<{ id: string; resumed: boolean }> {
  const e = env();
  const offered = await offeredVersionIds();
  return withService(async (c) => {
    const consent = await c.query<{ granted: boolean }>(
      `select granted from public.consent_events where participant_id = $1 and purpose = 'ai_processing' order by created_at desc, id desc limit 1`,
      [participantId],
    );
    if (!consent.rows[0]?.granted) throw new AppError(403, "consent_required", "Comparisons need your permission to process your response. You can change this on the privacy page.");

    const versions = (
      await c.query<{ id: string; family_id: string; version: number; variant: string }>(
        `select id, family_id, version, variant from public.problem_versions where slug = $1 and status = 'published' order by version desc`,
        [familySlug],
      )
    ).rows.filter((v) => offered.has(v.id));
    if (!versions.length) throw new AppError(404, "not_found", "That challenge isn't available.");
    const latest = Math.max(...versions.map((v) => v.version));
    const candidates = versions.filter((v) => v.version === latest);
    const familyId = candidates[0].family_id;

    // Resume an unfinished draft instead of creating duplicates.
    const draft = await c.query<{ id: string }>(
      `select id from public.attempts where participant_id = $1 and family_id = $2 and state = 'DRAFT' and study_version = $3 order by started_at desc limit 1`,
      [participantId, familyId, e.STUDY_VERSION],
    );
    if (draft.rowCount) return { id: draft.rows[0].id, resumed: true };

    const recent = await c.query<{ n: string }>(`select count(*) as n from public.attempts where participant_id = $1 and started_at > now() - interval '1 day'`, [participantId]);
    if (Number(recent.rows[0].n) >= e.MAX_ATTEMPTS_PER_DAY) throw new AppError(429, "quota", "You've reached today's limit of challenges for this session. Please come back tomorrow.");

    // Exposure: any earlier attempt in this family makes this a repeat; a revealed one makes it previously exposed.
    const prior = await c.query<{ revealed: boolean }>(
      `select bool_or(state <> 'DRAFT') as revealed from public.attempts where participant_id = $1 and family_id = $2 having count(*) > 0`,
      [participantId, familyId],
    );
    const exposure = !prior.rowCount ? "first_exposure" : prior.rows[0].revealed ? "previously_revealed" : "repeat_family";

    // Server-controlled arm: matched variants are assigned uniformly at random.
    const pick = candidates[crypto.randomInt(0, candidates.length)];
    const arm = pick.variant;
    const r = await c.query<{ id: string }>(
      `insert into public.attempts (participant_id, problem_version_id, family_id, study_version, study_mode, study_arm, exposure)
       values ($1,$2,$3,$4,$5,$6,$7) returning id`,
      [participantId, pick.id, familyId, e.STUDY_VERSION, e.APP_MODE, arm, exposure],
    );
    return { id: r.rows[0].id, resumed: false };
  });
}

/* ------------------------------------------------------------------ workspace */

export interface WorkspaceView {
  attempt: { id: string; state: string; exposure: string; study_mode: string; started_at: string };
  problem: PublicProblem;
}

export async function getWorkspace(participantId: string, attemptId: string): Promise<WorkspaceView> {
  if (!z.string().uuid().safeParse(attemptId).success) throw new AppError(404, "not_found", "Attempt not found.");
  return withUser(participantId, async (c) => {
    const a = await c.query(`select id, state, exposure, study_mode, started_at, problem_version_id from public.attempts where id = $1`, [attemptId]);
    if (!a.rowCount) throw new AppError(404, "not_found", "Attempt not found.");
    const p = await c.query<PublicProblem>(
      `select id, family_id, slug, version, variant, category, difficulty, est_minutes, title, public_payload, provenance from public.problem_versions where id = $1`,
      [a.rows[0].problem_version_id],
    );
    const row = a.rows[0];
    return { attempt: { id: row.id, state: row.state, exposure: row.exposure, study_mode: row.study_mode, started_at: row.started_at }, problem: p.rows[0] };
  });
}

/* ------------------------------------------------------------------ submit */

export async function submitFirstResponse(participantId: string, attemptId: string, input: SubmitInput) {
  const ws = await getWorkspace(participantId, attemptId);
  if (ws.attempt.state === "DRAFT") assertCompleteAnswer(ws.problem.public_payload.answer_format, input.final_answer);
  // The database function re-checks ownership (auth.uid()), state, and idempotency atomically.
  return withUser(participantId, async (c) => {
    const r = await c.query<{ submission_id: string; job_id: string; replayed: boolean }>(
      `select * from public.submit_first_response($1, $2, $3, $4, $5, $6, $7)`,
      [attemptId, input.final_answer, input.main_approach, input.alternatives, input.assumptions, input.confidence, input.idempotency_key],
    );
    return r.rows[0];
  });
}

/* ------------------------------------------------------------------ result */

export type EvaluationState = "locked_pending" | "evaluating" | "ready" | "failed_retrying" | "failed_needs_retry";

export interface ResultView {
  attempt: { id: string; state: string; exposure: string; study_mode: string; submitted_at: string; revealed_at: string | null };
  problem: PublicProblem;
  submission: { final_answer: unknown; main_approach: string; alternatives: string | null; assumptions: string | null; confidence: number | null; locked_at: string; redacted: boolean };
  evaluation_state: EvaluationState;
  job: { attempt_count: number; max_attempts: number; next_run_at: string | null; last_error_code: string | null } | null;
  answer_check: { human: ValidationResult; ai: ValidationResult } | null;
  human_doc: ExplanationDoc;
  ai: { source: "model" | "simulated_demo"; model_id: string; doc: ExplanationDoc; cited_constraint_ids: string[]; final_answer: unknown } | null;
  comparison: (StoredComparison & { offsets_valid: boolean; kind: string; model_id: string | null; prompt_version: string | null; rejected_findings_count: number }) | null;
  review_state: string | null;
  versions: Record<string, string | null> | null;
  reviewed_explanation: { text: string; accepted_summary: string } | null;
  revisions: { id: string; revised_answer: unknown; note: string | null; created_at: string; validation: ValidationResult | null }[];
  feedback: { id: string; finding_id: string | null; kind: string; created_at: string }[];
}

export async function getResult(participantId: string, attemptId: string): Promise<ResultView> {
  if (!z.string().uuid().safeParse(attemptId).success) throw new AppError(404, "not_found", "Attempt not found.");
  // 1) Ownership + lock state, under RLS.
  const own = await withUser(participantId, async (c) => {
    const a = await c.query(`select id, state, exposure, study_mode, submitted_at, revealed_at, problem_version_id from public.attempts where id = $1`, [attemptId]);
    if (!a.rowCount) throw new AppError(404, "not_found", "Attempt not found.");
    if (a.rows[0].state === "DRAFT") throw new AppError(409, "not_locked", "Submit your first response to see the comparison.");
    const s = await c.query(`select final_answer, main_approach, alternatives, assumptions, confidence, locked_at, redacted_at from public.first_submissions where attempt_id = $1`, [attemptId]);
    const p = await c.query<PublicProblem>(
      `select id, family_id, slug, version, variant, category, difficulty, est_minutes, title, public_payload, provenance from public.problem_versions where id = $1`,
      [a.rows[0].problem_version_id],
    );
    const rev = await c.query(`select id, revised_answer, note, created_at, revision_validation from public.revisions where attempt_id = $1 order by created_at`, [attemptId]);
    const fb = await c.query(`select id, finding_id, kind, created_at from public.feedback where attempt_id = $1 order by created_at`, [attemptId]);
    return { attempt: a.rows[0], submission: s.rows[0], problem: p.rows[0], revisions: rev.rows, feedback: fb.rows };
  });

  // 2) Privileged reads, re-checking the owner explicitly.
  const priv = await withService(async (c) => {
    const ev = await c.query(`select * from public.evaluations where attempt_id = $1 and participant_id = $2`, [attemptId, participantId]);
    const job = await c.query(`select attempt_count, max_attempts, next_run_at, last_error_code, status from private.evaluation_jobs where attempt_id = $1`, [attemptId]);
    let baseline = null;
    let key = null;
    if (ev.rowCount) {
      baseline = (await c.query(`select source, model_id, output from private.ai_baselines where id = $1`, [ev.rows[0].baseline_id])).rows[0];
      key = (await c.query(`select reviewed_explanation, validator, validator_version from private.private_problem_keys where problem_version_id = $1`, [own.problem.id])).rows[0];
      if (!own.attempt.revealed_at) {
        await c.query(`update public.attempts set revealed_at = now() where id = $1 and participant_id = $2 and revealed_at is null`, [attemptId, participantId]);
      }
    }
    return { ev: ev.rows[0], job: job.rows[0], baseline, key };
  });

  const payload = PublicPayloadSchema.parse(own.problem.public_payload);
  const format = payload.answer_format;
  const sub = own.submission;
  const humanDoc = humanExplanation(format, sub);

  let evaluation_state: EvaluationState = "locked_pending";
  if (own.attempt.state === "READY") evaluation_state = "ready";
  else if (own.attempt.state === "EVALUATING") evaluation_state = "evaluating";
  else if (own.attempt.state === "EVALUATION_FAILED") evaluation_state = priv.job?.status === "dead" ? "failed_needs_retry" : "failed_retrying";

  let ai: ResultView["ai"] = null;
  if (priv.baseline) {
    const out = SolverOutputSchema.parse(priv.baseline.output);
    ai = { source: priv.baseline.source, model_id: priv.baseline.model_id, doc: aiExplanation(format, out), cited_constraint_ids: out.cited_constraint_ids, final_answer: out.final_answer };
  }

  let comparison: ResultView["comparison"] = null;
  if (priv.ev?.comparison && priv.ev.comparison_status === "complete") {
    const comp = priv.ev.comparison as StoredComparison;
    const offsets_valid = !!ai && comp.text_hashes.human === sha256(humanDoc.text) && comp.text_hashes.ai === sha256(ai.doc.text);
    comparison = { ...comp, offsets_valid, kind: priv.ev.comparator_kind, model_id: priv.ev.comparator_model_id, prompt_version: priv.ev.comparator_prompt_version, rejected_findings_count: priv.ev.rejected_findings_count };
  }

  let revisions: ResultView["revisions"] = own.revisions.map((r: any) => ({ id: r.id, revised_answer: r.revised_answer, note: r.note, created_at: r.created_at, validation: r.revision_validation }));
  if (priv.key) {
    const validator = ValidatorConfigSchema.parse(priv.key.validator);
    revisions = revisions.map((r) => ({ ...r, validation: r.validation ?? validateAnswer(format, validator, priv.key.validator_version, r.revised_answer) }));
  }

  return {
    attempt: { id: own.attempt.id, state: own.attempt.state, exposure: own.attempt.exposure, study_mode: own.attempt.study_mode, submitted_at: own.attempt.submitted_at, revealed_at: own.attempt.revealed_at },
    problem: own.problem,
    submission: { final_answer: sub.final_answer, main_approach: sub.main_approach, alternatives: sub.alternatives, assumptions: sub.assumptions, confidence: sub.confidence, locked_at: sub.locked_at, redacted: !!sub.redacted_at },
    evaluation_state,
    job: priv.job ? { attempt_count: priv.job.attempt_count, max_attempts: priv.job.max_attempts, next_run_at: priv.job.next_run_at, last_error_code: priv.job.last_error_code } : null,
    answer_check: priv.ev ? { human: priv.ev.human_validation, ai: priv.ev.ai_validation } : null,
    human_doc: humanDoc,
    ai: priv.ev ? ai : null,
    comparison,
    review_state: priv.ev?.review_state ?? null,
    versions: priv.ev
      ? { study: priv.ev.study_version, validator: priv.ev.validator_version, rubric: priv.ev.rubric_version, schema: priv.ev.schema_version, comparator_prompt: priv.ev.comparator_prompt_version, comparator_model: priv.ev.comparator_model_id, baseline_model: priv.baseline?.model_id ?? null }
      : null,
    reviewed_explanation: priv.ev && priv.key ? priv.key.reviewed_explanation : null,
    revisions,
    feedback: own.feedback,
  };
}

/* ------------------------------------------------------------------ post-reveal */

export async function addRevision(participantId: string, attemptId: string, input: z.infer<typeof RevisionInputSchema>) {
  const view = await getResult(participantId, attemptId); // ownership + lock + reveal checks
  if (!view.answer_check) throw new AppError(409, "not_revealed", "You can revise after the answer check is available.");
  if (view.revisions.length >= 3) throw new AppError(429, "revision_limit", "You've already added three revisions to this attempt.");
  const format = view.problem.public_payload.answer_format;
  assertCompleteAnswer(format, input.revised_answer);
  return withService(async (c) => {
    const key = (await c.query(`select validator, validator_version from private.private_problem_keys where problem_version_id = $1`, [view.problem.id])).rows[0];
    const validation = validateAnswer(format, ValidatorConfigSchema.parse(key.validator), key.validator_version, input.revised_answer);
    const r = await c.query<{ id: string }>(
      `insert into public.revisions (attempt_id, participant_id, revised_answer, note, assistance_shown, revision_validation, ai_shown_at)
       select a.id, a.participant_id, $3, $4, $5, $6, coalesce(a.revealed_at, now())
         from public.attempts a where a.id = $1 and a.participant_id = $2
       returning id`,
      [attemptId, participantId, input.revised_answer, input.note, view.comparison ? "full_comparison" : "answer_check_only", validation],
    );
    if (!r.rowCount) throw new AppError(404, "not_found", "Attempt not found.");
    return { id: r.rows[0].id, validation };
  });
}

export async function addFeedback(participantId: string, attemptId: string, input: z.infer<typeof FeedbackInputSchema>) {
  const view = await getResult(participantId, attemptId);
  if (view.feedback.length >= 20) throw new AppError(429, "feedback_limit", "Thanks — we've received plenty of feedback on this attempt.");
  if (input.finding_id && !view.comparison?.findings.some((f) => f.id === input.finding_id)) {
    throw new AppError(400, "unknown_finding", "That finding isn't part of this result.");
  }
  return withService(async (c) => {
    const r = await c.query<{ id: string }>(
      `insert into public.feedback (attempt_id, participant_id, finding_id, kind, comment)
       select a.id, a.participant_id, $3, $4, $5 from public.attempts a where a.id = $1 and a.participant_id = $2 returning id`,
      [attemptId, participantId, input.finding_id, input.kind, input.comment],
    );
    if (!r.rowCount) throw new AppError(404, "not_found", "Attempt not found.");
    if (input.kind === "dispute") {
      await c.query(`update public.evaluations set review_state = 'disputed' where attempt_id = $1 and review_state = 'automated_provisional'`, [attemptId]);
    }
    return { id: r.rows[0].id };
  });
}
