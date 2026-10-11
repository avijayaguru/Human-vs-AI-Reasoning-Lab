/**
 * Freeze the AI baseline used for every problem version in a study version.
 * Only independently reviewed problem versions with a model baseline for the
 * configured solver are frozen. Re-running never changes an existing selection.
 *
 *   STUDY_VERSION=study-v1 npm run study:freeze
 */
import "./_env";
import { getPool, withService } from "@/lib/db/pool";
import { env } from "@/lib/env";

async function main() {
  const e = env();
  if (e.STUDY_VERSION.startsWith("demo")) throw new Error("Demo study versions use simulated baselines (seeded automatically). Set STUDY_VERSION=study-v1 etc.");
  if (!e.AI_SOLVER_MODEL) throw new Error("Set AI_SOLVER_MODEL to the model whose baselines should be frozen.");
  await withService(async (c) => {
    const rows = await c.query<{ id: string; review_status: string; baseline_id: string | null }>(
      `select p.id, p.review_status,
              (select b.id from private.ai_baselines b where b.problem_version_id = p.id and b.source = 'model' and b.model_id = $1 order by b.created_at desc limit 1) as baseline_id
         from public.problem_versions p where p.status = 'published' order by p.id`,
      [e.AI_SOLVER_MODEL],
    );
    let frozen = 0;
    for (const r of rows.rows) {
      if (r.review_status !== "independently_reviewed") { console.log(`skip ${r.id}: not independently reviewed yet`); continue; }
      if (!r.baseline_id) { console.log(`skip ${r.id}: no model baseline for ${e.AI_SOLVER_MODEL}`); continue; }
      const ins = await c.query(
        `insert into private.study_baseline_selection (study_version, problem_version_id, arm, baseline_id) values ($1,$2,'default',$3) on conflict do nothing returning baseline_id`,
        [e.STUDY_VERSION, r.id, r.baseline_id],
      );
      if (ins.rowCount) frozen++;
      else console.log(`keep ${r.id}: already frozen for ${e.STUDY_VERSION}`);
    }
    console.log(`${frozen} selection(s) frozen for ${e.STUDY_VERSION}.`);
  });
}
main().catch((err) => { console.error(err.message); process.exitCode = 1; }).finally(() => getPool().end());
