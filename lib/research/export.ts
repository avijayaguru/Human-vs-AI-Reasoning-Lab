/**
 * De-identified research export (admin only). Only rows from
 * private.research_eligible_attempts are included. Participant ids are replaced with
 * a keyed hash (EXPORT_SALT), raw explanations are excluded unless explicitly
 * requested, and timestamps are reduced to dates plus durations.
 * See analysis/DATA_DICTIONARY.md for every column.
 */
import crypto from "node:crypto";
import type { Client, PoolClient } from "pg";

type Q = Pick<Client | PoolClient, "query">;

export const EXPORT_VERSION = "research-export@1";

export interface ExportRow {
  export_version: string;
  participant_key: string;
  attempt_key: string;
  task_family: string;
  task_version: string;
  category: string;
  difficulty: string;
  study_version: string;
  study_arm: string;
  exposure: string;
  first_exposure: boolean;
  human_status: string;
  ai_status: string;
  paired_outcome: string;
  human_failed_constraints: string;
  ai_failed_constraints: string;
  confidence: number | null;
  seconds_to_submit: number | null;
  submitted_date: string;
  human_alternatives_count: number | null;
  ai_alternatives_count: number | null;
  human_constraints_stated: number | null;
  ai_constraints_stated: number | null;
  constraints_total: number;
  revision_count: number;
  first_revision_status: string | null;
  baseline_model: string;
  baseline_prompt_version: string;
  comparator_kind: string | null;
  comparator_model: string | null;
  comparator_prompt_version: string | null;
  validator_version: string;
  rubric_version: string;
  schema_version: string;
  review_state: string;
  rejected_findings_count: number;
  human_explanation?: string | null;
}

function hmac(salt: string, value: string) {
  return crypto.createHmac("sha256", salt).update(value).digest("hex").slice(0, 16);
}

export function pairedOutcome(h: string, a: string) {
  if (h === "unverified" || a === "unverified") return "unverified";
  if (h === "correct" && a === "correct") return "both_correct";
  if (h === "correct") return "human_only_correct";
  if (a === "correct") return "ai_only_correct";
  return "neither_correct";
}

export async function buildExport(db: Q, opts: { studyVersion: string; salt: string; includeText?: boolean }): Promise<ExportRow[]> {
  if (!opts.salt || opts.salt.length < 16) throw new Error("EXPORT_SALT (16+ chars) is required for de-identified exports");
  const r = await db.query(
    `select x.id, x.participant_id, x.family_id, x.problem_version_id, x.study_version, x.study_arm, x.exposure,
            x.started_at, x.submitted_at,
            p.category, p.difficulty, p.public_payload,
            s.confidence, s.main_approach, s.alternatives, s.assumptions,
            e.human_validation, e.ai_validation, e.comparison, e.comparator_kind, e.comparator_model_id,
            e.comparator_prompt_version, e.validator_version, e.rubric_version, e.schema_version, e.review_state,
            e.rejected_findings_count,
            b.model_id as baseline_model, b.prompt_version as baseline_prompt_version,
            (select count(*) from public.revisions rv where rv.attempt_id = x.id) as revision_count,
            (select rv.revision_validation->>'status' from public.revisions rv where rv.attempt_id = x.id order by rv.created_at limit 1) as first_revision_status
       from private.research_eligible_attempts x
       join public.problem_versions p on p.id = x.problem_version_id
       join public.first_submissions s on s.attempt_id = x.id
       join public.evaluations e on e.attempt_id = x.id
       join private.ai_baselines b on b.id = x.selected_baseline_id
      where x.study_version = $1
      order by x.submitted_at`,
    [opts.studyVersion],
  );
  return r.rows.map((row) => {
    const failed = (v: { checks?: { constraint_id: string; passed: boolean }[] }) => (v.checks ?? []).filter((c) => !c.passed).map((c) => c.constraint_id).join("|");
    const comp = row.comparison as null | { alternatives: Record<string, { count: number }>; constraint_matrix: { human: { status: string }; ai: { status: string } }[] };
    const stated = (side: "human" | "ai") => (comp ? comp.constraint_matrix.filter((m) => m[side].status === "explicit").length : null);
    const out: ExportRow = {
      export_version: EXPORT_VERSION,
      participant_key: hmac(opts.salt, "p:" + row.participant_id),
      attempt_key: hmac(opts.salt, "a:" + row.id),
      task_family: row.family_id,
      task_version: row.problem_version_id,
      category: row.category,
      difficulty: row.difficulty,
      study_version: row.study_version,
      study_arm: row.study_arm,
      exposure: row.exposure,
      first_exposure: row.exposure === "first_exposure",
      human_status: row.human_validation.status,
      ai_status: row.ai_validation.status,
      paired_outcome: pairedOutcome(row.human_validation.status, row.ai_validation.status),
      human_failed_constraints: failed(row.human_validation),
      ai_failed_constraints: failed(row.ai_validation),
      confidence: row.confidence,
      seconds_to_submit: row.submitted_at && row.started_at ? Math.round((new Date(row.submitted_at).getTime() - new Date(row.started_at).getTime()) / 1000) : null,
      submitted_date: new Date(row.submitted_at).toISOString().slice(0, 10),
      human_alternatives_count: comp ? comp.alternatives.human.count : null,
      ai_alternatives_count: comp ? comp.alternatives.ai.count : null,
      human_constraints_stated: stated("human"),
      ai_constraints_stated: stated("ai"),
      constraints_total: row.public_payload.constraints.length,
      revision_count: Number(row.revision_count),
      first_revision_status: row.first_revision_status,
      baseline_model: row.baseline_model,
      baseline_prompt_version: row.baseline_prompt_version,
      comparator_kind: row.comparator_kind,
      comparator_model: row.comparator_model_id,
      comparator_prompt_version: row.comparator_prompt_version,
      validator_version: row.validator_version,
      rubric_version: row.rubric_version,
      schema_version: row.schema_version,
      review_state: row.review_state,
      rejected_findings_count: row.rejected_findings_count,
    };
    if (opts.includeText) out.human_explanation = [row.main_approach, row.alternatives, row.assumptions].filter(Boolean).join("\n---\n");
    return out;
  });
}

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    if (v === null || v === undefined) return "";
    const s = String(v);
    // Neutralise spreadsheet formula injection as well as quoting.
    const safe = typeof v === "string" && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n") + "\n";
}

/**
 * Completion/dropout funnel per task family, counted over consenting, non-withdrawn
 * participants in study mode. Counts only — no rows, no text.
 */
export async function buildFunnel(db: Q, studyVersion: string) {
  const r = await db.query(
    `select a.family_id,
            count(*) filter (where true) as started,
            count(*) filter (where a.state <> 'DRAFT') as submitted,
            count(*) filter (where a.state = 'READY') as evaluated,
            count(distinct a.participant_id) as participants
       from public.attempts a
       join public.participants p on p.id = a.participant_id
      where a.study_version = $1 and a.study_mode = 'study' and a.exposure = 'first_exposure'
        and p.research_withdrawn_at is null
        and (select c.granted from public.consent_events c where c.participant_id = a.participant_id and c.purpose = 'research_reuse'
              order by c.created_at desc, c.id desc limit 1) is true
      group by a.family_id order by a.family_id`,
    [studyVersion],
  );
  return r.rows.map((x) => ({ family_id: x.family_id, started: Number(x.started), submitted: Number(x.submitted), evaluated: Number(x.evaluated), participants: Number(x.participants) }));
}
