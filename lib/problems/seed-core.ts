/**
 * Seeding logic shared by scripts/seed.ts and the database tests.
 * - Inserts each problem version once; refuses to silently change a published version.
 * - Loads simulated demo baselines (source = 'simulated_demo') and, for demo study
 *   versions only, freezes them as the selected baselines.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { Client, PoolClient } from "pg";
import { contentHash, loadProblemSeeds } from "./load";
import { SolverOutputSchema } from "@/lib/ai/schemas";
import { validateAnswer } from "@/lib/evaluation/validate";

type Q = Pick<Client | PoolClient, "query">;

export const SIMULATED_CONFIG = {
  provider: "none",
  model_id: "simulated-demo",
  prompt_version: "simulated-demo@1",
  schema_version: "solver-output@1",
};

export async function seedProblems(db: Q, opts: { quiet?: boolean } = {}) {
  const seeds = loadProblemSeeds();
  let inserted = 0;
  for (const s of seeds) {
    const hash = contentHash(s);
    const existing = await db.query<{ content_hash: string }>("select content_hash from public.problem_versions where id = $1", [s.id]);
    if (existing.rowCount) {
      if (existing.rows[0].content_hash !== hash) {
        throw new Error(`Problem ${s.id} is already published with different content. Publish a new version instead of editing it.`);
      }
      continue;
    }
    const reviewed = s.private.review.independent_review.status === "approved" ? "independently_reviewed" : "author_checked";
    await db.query(
      `insert into public.problem_versions
        (id, family_id, slug, version, variant, category, difficulty, est_minutes, title, public_payload, provenance, status, review_status, content_hash, published_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'published',$12,$13, now())`,
      [s.id, s.family_id, s.slug, s.version, s.variant, s.category, s.difficulty, s.est_minutes, s.title, s.public, s.provenance, reviewed, hash],
    );
    await db.query(
      `insert into private.private_problem_keys (problem_version_id, validator, rubric, reviewed_explanation, review, validator_version, rubric_version)
       values ($1,$2,$3,$4,$5,$6,$7)`,
      [s.id, s.private.validator, s.private.rubric, s.private.reviewed_explanation, s.private.review, s.private.validator_version, s.private.rubric.version],
    );
    inserted++;
  }
  if (!opts.quiet) console.log(`problems: ${inserted} inserted, ${seeds.length - inserted} unchanged`);
  return seeds;
}

export async function seedSimulatedBaselines(db: Q, studyVersion: string, opts: { quiet?: boolean } = {}) {
  const seeds = loadProblemSeeds();
  const file = JSON.parse(fs.readFileSync(path.join(process.cwd(), "content/simulated-baselines/demo-baselines.json"), "utf8"));
  const configHash = crypto.createHash("sha256").update(JSON.stringify(SIMULATED_CONFIG)).digest("hex");
  let selected = 0;
  for (const b of file.baselines as { problem_version_id: string; output: unknown }[]) {
    const seed = seeds.find((s) => s.id === b.problem_version_id);
    if (!seed) throw new Error(`Simulated baseline for unknown problem ${b.problem_version_id}`);
    const output = SolverOutputSchema.parse(b.output);
    // Must be interpretable by the same validator used for humans (it may still be wrong on purpose).
    const check = validateAnswer(seed.public.answer_format, seed.private.validator, seed.private.validator_version, output.final_answer);
    if (check.status === "unverified") throw new Error(`Simulated baseline for ${seed.id} is not in the answer format`);
    const promptHash = crypto.createHash("sha256").update("simulated:" + JSON.stringify(output)).digest("hex");
    const row = await db.query<{ id: string }>(
      `insert into private.ai_baselines (problem_version_id, source, provider, model_id, prompt_version, prompt_hash, schema_version, config_hash, output, generation_settings)
       values ($1,'simulated_demo',$2,$3,$4,$5,$6,$7,$8,'{}'::jsonb)
       on conflict (problem_version_id, config_hash) do update set problem_version_id = excluded.problem_version_id
       returning id`,
      [seed.id, SIMULATED_CONFIG.provider, SIMULATED_CONFIG.model_id, SIMULATED_CONFIG.prompt_version, promptHash, SIMULATED_CONFIG.schema_version, configHash, output],
    );
    if (studyVersion.startsWith("demo")) {
      await db.query(
        `insert into private.study_baseline_selection (study_version, problem_version_id, arm, baseline_id)
         values ($1,$2,'default',$3) on conflict do nothing`,
        [studyVersion, seed.id, row.rows[0].id],
      );
      selected++;
    }
  }
  if (!opts.quiet) console.log(`simulated baselines loaded; ${selected} selected for ${studyVersion}`);
}
