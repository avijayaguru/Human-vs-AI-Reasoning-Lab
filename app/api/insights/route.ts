import { handle, json } from "@/lib/http";
import { withAnon } from "@/lib/db/pool";

export const dynamic = "force-dynamic";

/** Reviewed, approved aggregate releases only. Read as `anon`, so drafts are invisible by policy. */
export const GET = handle(async () => {
  const rows = await withAnon(async (c) =>
    (await c.query(`select id, study_version, min_cell, eligible_participants, eligible_attempts, payload, approved_at from public.published_aggregates order by approved_at desc limit 5`)).rows,
  );
  return json({ releases: rows });
});
