/**
 * Retention: redact free text after the configured periods (proposed 30 days for
 * practice, 90 days for consented research). Answers, validator outcomes and
 * de-identified counts are kept; explanations, revision notes, feedback comments
 * and quoted excerpts are removed.
 */
import type { Client, PoolClient } from "pg";

type Q = Pick<Client | PoolClient, "query">;

export async function purgeExpiredText(db: Q, opts: { practiceDays: number; researchDays: number; dryRun?: boolean }) {
  const due = await db.query<{ attempt_id: string }>(
    `select s.attempt_id
       from public.first_submissions s
       join public.attempts a on a.id = s.attempt_id
      where s.redacted_at is null
        and s.locked_at < now() - make_interval(days => case
              when exists (select 1 from private.research_eligible_attempts r where r.id = a.id) then $2::int
              else $1::int end)`,
    [opts.practiceDays, opts.researchDays],
  );
  const ids = due.rows.map((r) => r.attempt_id);
  if (opts.dryRun || !ids.length) return { due: ids.length, redacted: 0 };
  // Must run inside a transaction: the flag is transaction-local and is the only way past the immutability trigger.
  await db.query("select set_config('app.allow_redaction', 'on', true)");
  await db.query(
    `update public.first_submissions set main_approach = '[removed under retention policy]', alternatives = null, assumptions = null, redacted_at = now() where attempt_id = any($1)`,
    [ids],
  );
  await db.query(`update public.revisions set note = null where attempt_id = any($1)`, [ids]);
  await db.query(`update public.feedback set comment = null where attempt_id = any($1)`, [ids]);
  await db.query(
    `update public.evaluations
        set comparison = jsonb_set(
              jsonb_set(comparison, '{findings}',
                coalesce((select jsonb_agg(jsonb_set(f, '{evidence_excerpt}', 'null'::jsonb)) from jsonb_array_elements(comparison->'findings') f), '[]'::jsonb)),
              '{alternatives,human,excerpts}', '[]'::jsonb)
      where attempt_id = any($1) and comparison is not null`,
    [ids],
  );
  await db.query("select set_config('app.allow_redaction', 'off', true)");
  return { due: ids.length, redacted: ids.length };
}
