/**
 * Research aggregates. Inputs come only from private.research_eligible_attempts
 * (study mode, model baseline, READY, consented, not withdrawn) AND first exposure.
 * Small cells are suppressed. Nothing here is public until a reviewer approves a
 * draft release (scripts/build-insights.ts --approve).
 */
import type { Client, PoolClient } from "pg";

type Q = Pick<Client | PoolClient, "query">;

export interface DomainRow {
  category: string;
  participants: number;
  attempts: number;
  /** null = suppressed because the cell is smaller than min_cell. */
  both_correct: number | null;
  human_only: number | null;
  ai_only: number | null;
  neither: number | null;
  unverified_excluded: number;
  suppressed: boolean;
}

export interface AggregatePayload {
  study_version: string;
  min_cell: number;
  generated_at: string;
  notes: string[];
  domains: DomainRow[];
  totals: { participants: number; attempts: number };
}

export async function computeAggregates(db: Q, studyVersion: string, minCell: number): Promise<AggregatePayload> {
  const r = await db.query<{ category: string; participant_id: string; h: string; a: string }>(
    `select p.category, e.participant_id, e.human_validation->>'status' as h, e.ai_validation->>'status' as a
       from private.research_eligible_attempts x
       join public.evaluations e on e.attempt_id = x.id
       join public.problem_versions p on p.id = x.problem_version_id
      where x.study_version = $1 and x.exposure = 'first_exposure'`,
    [studyVersion],
  );
  const byCat = new Map<string, typeof r.rows>();
  for (const row of r.rows) byCat.set(row.category, [...(byCat.get(row.category) ?? []), row]);
  const cell = (n: number) => (n > 0 && n < minCell ? null : n);
  const domains: DomainRow[] = [];
  for (const [category, rows] of byCat) {
    const verified = rows.filter((x) => x.h !== "unverified" && x.a !== "unverified");
    const participants = new Set(rows.map((x) => x.participant_id)).size;
    const count = (h: string, a: string) => verified.filter((x) => x.h === h && x.a === a).length;
    const suppressed = participants < minCell || verified.length < minCell;
    domains.push({
      category,
      participants: suppressed ? 0 : participants,
      attempts: suppressed ? 0 : verified.length,
      both_correct: suppressed ? null : cell(count("correct", "correct")),
      human_only: suppressed ? null : cell(count("correct", "incorrect")),
      ai_only: suppressed ? null : cell(count("incorrect", "correct")),
      neither: suppressed ? null : cell(count("incorrect", "incorrect")),
      unverified_excluded: suppressed ? 0 : rows.length - verified.length,
      suppressed,
    });
  }
  return {
    study_version: studyVersion,
    min_cell: minCell,
    generated_at: new Date().toISOString(),
    notes: [
      "First-exposure, consented attempts only; withdrawn participants are excluded.",
      "All participants were compared with one frozen AI baseline per task, so these numbers do not measure AI run-to-run variation.",
      "Self-selected participants: descriptive only, not a population estimate.",
      `Cells smaller than ${minCell} are hidden.`,
    ],
    domains: domains.sort((a, b) => a.category.localeCompare(b.category)),
    totals: { participants: new Set(r.rows.map((x) => x.participant_id)).size, attempts: r.rows.length },
  };
}

export async function saveDraft(db: Q, payload: AggregatePayload) {
  const r = await db.query<{ id: string }>(
    `insert into public.published_aggregates (study_version, status, min_cell, eligible_participants, eligible_attempts, payload)
     values ($1, 'draft', $2, $3, $4, $5) returning id`,
    [payload.study_version, payload.min_cell, payload.totals.participants, payload.totals.attempts, payload],
  );
  return r.rows[0].id;
}

export async function approveDraft(db: Q, id: string, approver: string) {
  const r = await db.query(
    `update public.published_aggregates set status = 'approved', approved_at = now(), approved_by = $2 where id = $1 and status = 'draft' returning id`,
    [id, approver],
  );
  if (!r.rowCount) throw new Error("Only a current (non-stale) draft can be approved. Rebuild it first.");
}
