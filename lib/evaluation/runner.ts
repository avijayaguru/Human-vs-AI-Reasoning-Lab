import "server-only";
/**
 * Durable evaluation worker.
 *
 *  claim job (atomic, leased) → attempt EVALUATING → validators (human + AI, same rules)
 *  → store answer check → comparator → evidence checks → store → READY
 *
 * Any failure keeps the locked first response untouched, records a short error code
 * (never free text), sets EVALUATION_FAILED, and schedules a bounded retry with
 * backoff; after max attempts the job is 'dead' and needs a manual retry.
 * Work is fenced by the lease owner, so a worker whose lease expired cannot
 * overwrite the result of the worker that took over.
 */
import crypto from "node:crypto";
import { withService } from "@/lib/db/pool";
import { env } from "@/lib/env";
import { log } from "@/lib/log";
import { SolverOutputSchema, COMPARATOR_SCHEMA_VERSION } from "@/lib/ai/schemas";
import { PublicPayloadSchema, RubricSchema, ValidatorConfigSchema } from "@/lib/problems/types";
import { validateAnswer, VALIDATOR_ENGINE_VERSION } from "./validate";
import { aiExplanation, humanExplanation } from "./explanation";
import { compareExplanations, type ComparatorConfig } from "./compare";
import { comparatorFromEnv } from "@/lib/ai/factory";

export interface RunOptions {
  workerId?: string;
  attemptId?: string;
  comparator?: ComparatorConfig;
  leaseSeconds?: number;
  random?: () => number;
}

export type RunResult = { status: "none" } | { status: "ready"; attemptId: string } | { status: "failed"; attemptId: string; code: string; terminal: boolean };

function backoffSeconds(attempt: number) {
  return Math.min(30 * 2 ** (attempt - 1), 15 * 60);
}

async function tokensUsedToday(): Promise<number> {
  return withService(async (c) => {
    const r = await c.query<{ n: string }>(
      `select coalesce(sum((token_usage->>'total_tokens')::bigint), 0) as n
         from public.evaluations where created_at > date_trunc('day', now())`,
    );
    return Number(r.rows[0].n);
  });
}

export async function processNextJob(opts: RunOptions = {}): Promise<RunResult> {
  const workerId = opts.workerId ?? `w-${crypto.randomUUID().slice(0, 8)}`;
  const e = env();
  const lease = opts.leaseSeconds ?? Math.ceil(e.AI_TIMEOUT_MS / 1000) + 30;

  const job = await withService(async (c) => {
    const r = await c.query("select * from private.claim_evaluation_job($1, $2, $3)", [workerId, lease, opts.attemptId ?? null]);
    return r.rows[0] as { id: string; attempt_id: string; attempt_count: number; max_attempts: number } | undefined;
  });
  if (!job) return { status: "none" };

  const fail = async (code: string): Promise<RunResult> => {
    const terminal = job.attempt_count >= job.max_attempts;
    await withService(async (c) => {
      const upd = await c.query(
        `update private.evaluation_jobs
            set status = $3, last_error_code = $4, lease_owner = null, lease_until = null,
                next_run_at = now() + make_interval(secs => $5), updated_at = now()
          where id = $1 and lease_owner = $2`,
        [job.id, workerId, terminal ? "dead" : "retry_scheduled", code.slice(0, 60), backoffSeconds(job.attempt_count)],
      );
      if (!upd.rowCount) return; // lease lost; the other worker owns the outcome
      await c.query("update public.attempts set state = 'EVALUATION_FAILED' where id = $1 and state in ('SUBMITTED','EVALUATING')", [job.attempt_id]);
      if (terminal) await c.query("update public.evaluations set comparison_status = 'failed' where attempt_id = $1 and comparison_status = 'pending'", [job.attempt_id]);
    });
    log.warn("evaluation_failed", { attempt: job.attempt_id, code, attempt_count: job.attempt_count, terminal });
    return { status: "failed", attemptId: job.attempt_id, code, terminal };
  };

  try {
    const ctx = await withService(async (c) => {
      await c.query("update public.attempts set state = 'EVALUATING' where id = $1 and state in ('SUBMITTED','EVALUATION_FAILED')", [job.attempt_id]);
      const r = await c.query(
        `select a.id, a.participant_id, a.study_version, a.selected_baseline_id,
                s.final_answer, s.main_approach, s.alternatives, s.assumptions, s.redacted_at,
                p.title, p.public_payload,
                k.validator, k.rubric, k.validator_version, k.rubric_version,
                b.output as baseline_output
           from public.attempts a
           join public.first_submissions s on s.attempt_id = a.id
           join public.problem_versions p on p.id = a.problem_version_id
           join private.private_problem_keys k on k.problem_version_id = a.problem_version_id
           join private.ai_baselines b on b.id = a.selected_baseline_id
          where a.id = $1`,
        [job.attempt_id],
      );
      return r.rows[0];
    });
    if (!ctx) return fail("context_missing");
    if (ctx.redacted_at) return fail("text_redacted");

    const payload = PublicPayloadSchema.parse(ctx.public_payload);
    const validator = ValidatorConfigSchema.parse(ctx.validator);
    const rubric = RubricSchema.parse(ctx.rubric);
    const baseline = SolverOutputSchema.safeParse(ctx.baseline_output);
    if (!baseline.success) return fail("baseline_invalid");

    // 1) Objective check — identical rules for both answers.
    const humanValidation = validateAnswer(payload.answer_format, validator, ctx.validator_version, ctx.final_answer);
    const aiValidation = validateAnswer(payload.answer_format, validator, ctx.validator_version, baseline.data.final_answer);

    await withService(async (c) => {
      await c.query(
        `insert into public.evaluations
           (attempt_id, participant_id, baseline_id, human_validation, ai_validation, schema_version, rubric_version, validator_version, study_version)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         on conflict (attempt_id) do update set human_validation = excluded.human_validation, ai_validation = excluded.ai_validation`,
        [ctx.id, ctx.participant_id, ctx.selected_baseline_id, humanValidation, aiValidation, COMPARATOR_SCHEMA_VERSION, ctx.rubric_version, `${ctx.validator_version}+${VALIDATOR_ENGINE_VERSION}`, ctx.study_version],
      );
    });

    // 2) Explanation comparison.
    const comparator = opts.comparator ?? comparatorFromEnv();
    if (comparator.kind === "model" && (await tokensUsedToday()) >= e.AI_DAILY_TOKEN_BUDGET) {
      log.warn("ai_budget_exhausted", {});
      return fail("budget_exhausted");
    }
    const human = humanExplanation(payload.answer_format, ctx);
    const ai = aiExplanation(payload.answer_format, baseline.data);
    const outcome = await compareExplanations({ problem: { title: ctx.title, public_payload: payload }, rubric, human, ai, config: comparator, random: opts.random });

    if (!outcome.ok) {
      if (outcome.usage) {
        await withService((c) => c.query("update public.evaluations set token_usage = $2 where attempt_id = $1", [job.attempt_id, outcome.usage]));
      }
      return fail(outcome.code);
    }

    const finished = await withService(async (c) => {
      const owned = await c.query(
        `update private.evaluation_jobs set status = 'succeeded', lease_owner = null, lease_until = null, last_error_code = null, updated_at = now()
          where id = $1 and lease_owner = $2`,
        [job.id, workerId],
      );
      if (!owned.rowCount) return false;
      await c.query(
        `update public.evaluations
            set comparison = $2, comparison_status = 'complete', comparator_kind = $3, comparator_model_id = $4,
                comparator_prompt_version = $5, comparator_prompt_hash = $6, ab_mapping = $7, token_usage = $8,
                rejected_findings_count = $9, completed_at = now()
          where attempt_id = $1`,
        [job.attempt_id, outcome.comparison, outcome.meta.kind, outcome.meta.model_id, outcome.meta.prompt_version, outcome.meta.prompt_hash, outcome.meta.ab_mapping, outcome.meta.usage, outcome.rejectedTotal],
      );
      await c.query("update public.attempts set state = 'READY' where id = $1 and state = 'EVALUATING'", [job.attempt_id]);
      return true;
    });
    if (!finished) return { status: "failed", attemptId: job.attempt_id, code: "lease_lost", terminal: false };
    log.info("evaluation_ready", { attempt: job.attempt_id, kind: outcome.meta.kind, rejected: outcome.rejectedTotal, token_total: outcome.meta.usage?.total_tokens ?? 0 });
    return { status: "ready", attemptId: job.attempt_id };
  } catch (err) {
    log.error("evaluation_exception", err, { attempt: job.attempt_id });
    return fail("exception");
  }
}

/** Jobs whose worker vanished after their final allowed attempt become 'dead' (never stuck 'running'). */
export async function sweepExpiredLeases() {
  return withService(async (c) => {
    const r = await c.query<{ attempt_id: string }>(
      `update private.evaluation_jobs set status = 'dead', last_error_code = 'lease_expired', lease_owner = null, updated_at = now()
        where status = 'running' and lease_until < now() and attempt_count >= max_attempts
        returning attempt_id`,
    );
    for (const row of r.rows) {
      await c.query("update public.attempts set state = 'EVALUATION_FAILED' where id = $1 and state in ('SUBMITTED','EVALUATING')", [row.attempt_id]);
      await c.query("update public.evaluations set comparison_status = 'failed' where attempt_id = $1 and comparison_status = 'pending'", [row.attempt_id]);
    }
    return r.rowCount ?? 0;
  });
}

/** Process due jobs until none remain or the limit is hit (cron / manual worker). */
export async function drainJobs(limit = 20, opts: RunOptions = {}) {
  await sweepExpiredLeases();
  const results: RunResult[] = [];
  for (let i = 0; i < limit; i++) {
    const r = await processNextJob(opts);
    if (r.status === "none") break;
    results.push(r);
  }
  return results;
}

/** Make a dead or scheduled job immediately due again, without unlocking anything. */
export async function requeueForRetry(attemptId: string, extraAttempts = 1) {
  return withService(async (c) => {
    const r = await c.query(
      `update private.evaluation_jobs
          set status = 'queued', next_run_at = now(),
              max_attempts = greatest(max_attempts, attempt_count + $2), updated_at = now()
        where attempt_id = $1 and status in ('retry_scheduled','dead') and attempt_count < 9
        returning id`,
      [attemptId, extraAttempts],
    );
    return (r.rowCount ?? 0) > 0;
  });
}
