/**
 * Precompute ONE independent AI baseline per published problem version for the
 * configured solver model — before any study participant arrives.
 *
 *   npm run baselines:generate -- --dry-run      # print exactly what the solver would receive
 *   npm run baselines:generate                   # call the provider and store baselines
 *   npm run baselines:generate -- --problem community.venue@1-with-constraint
 *
 * Independence: the request is built by buildSolverRequest() from the PUBLIC projection
 * (read as the `anon` role). No participant text or private key is in scope here.
 */
import "./_env";
import crypto from "node:crypto";
import { withAnon, withService, getPool } from "@/lib/db/pool";
import { env } from "@/lib/env";
import { buildSolverRequest, SOLVER_PROMPT_VERSION } from "@/lib/ai/prompts";
import { SolverOutputSchema, solverJsonSchema, SOLVER_SCHEMA_VERSION } from "@/lib/ai/schemas";
import { OpenAIProvider } from "@/lib/ai/provider";
import { validateAnswer } from "@/lib/evaluation/validate";
import { ValidatorConfigSchema, type PublicProblem } from "@/lib/problems/types";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const only = args.includes("--problem") ? args[args.indexOf("--problem") + 1] : null;

async function main() {
  const e = env();
  const problems = await withAnon(async (c) =>
    (await c.query<PublicProblem>(`select id, family_id, slug, version, variant, category, difficulty, est_minutes, title, public_payload, provenance from public.problem_versions order by id`)).rows,
  );
  const targets = problems.filter((p) => !only || p.id === only);
  if (!targets.length) throw new Error("No matching published problems.");

  if (dryRun) {
    const req = buildSolverRequest(targets[0]);
    console.log(`# ${targets.length} problem(s). Example request for ${targets[0].id}:\n\n[system]\n${req.system}\n\n[user]\n${req.user}`);
    return;
  }
  if (e.AI_PROVIDER !== "openai" || !e.OPENAI_API_KEY || !e.AI_SOLVER_MODEL) {
    throw new Error("Set AI_PROVIDER=openai, OPENAI_API_KEY and AI_SOLVER_MODEL to generate real baselines (or use --dry-run).");
  }
  const provider = OpenAIProvider.fromKey(e.OPENAI_API_KEY);
  const settings = { max_output_tokens: e.AI_MAX_OUTPUT_TOKENS, reasoning_effort: e.AI_REASONING_EFFORT ?? null, temperature: e.AI_TEMPERATURE ?? null, tools: "none" };
  let tokens = 0;

  for (const p of targets) {
    const req = buildSolverRequest(p);
    const configHash = crypto.createHash("sha256").update(JSON.stringify({ provider: "openai", model: e.AI_SOLVER_MODEL, settings, prompt: SOLVER_PROMPT_VERSION, prompt_hash: req.hash, schema: SOLVER_SCHEMA_VERSION })).digest("hex");
    const exists = await withService((c) => c.query("select id from private.ai_baselines where problem_version_id = $1 and config_hash = $2", [p.id, configHash]));
    if (exists.rowCount) {
      console.log(`skip ${p.id} (baseline exists for this configuration)`);
      continue;
    }
    const res = await provider.generateStructured({
      model: e.AI_SOLVER_MODEL,
      system: req.system,
      user: req.user,
      schemaName: "solver_output",
      jsonSchema: solverJsonSchema(p.public_payload.answer_format),
      zod: SolverOutputSchema,
      maxOutputTokens: e.AI_MAX_OUTPUT_TOKENS,
      timeoutMs: Math.max(e.AI_TIMEOUT_MS, 60000),
      reasoningEffort: e.AI_REASONING_EFFORT,
      temperature: e.AI_TEMPERATURE,
    });
    if (res.kind !== "ok") {
      console.error(`FAILED ${p.id}: ${res.kind}${"issues" in res ? ` (${res.issues})` : ""} — nothing stored; re-run to retry.`);
      continue;
    }
    tokens += res.usage?.total_tokens ?? 0;
    const key = await withService((c) => c.query("select validator, validator_version from private.private_problem_keys where problem_version_id = $1", [p.id]));
    const check = validateAnswer(p.public_payload.answer_format, ValidatorConfigSchema.parse(key.rows[0].validator), key.rows[0].validator_version, res.data.final_answer);
    await withService((c) =>
      c.query(
        `insert into private.ai_baselines (problem_version_id, source, provider, model_id, model_snapshot, generation_settings, prompt_version, prompt_hash, schema_version, config_hash, output, usage)
         values ($1,'model','openai',$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [p.id, e.AI_SOLVER_MODEL, res.modelId, settings, SOLVER_PROMPT_VERSION, req.hash, SOLVER_SCHEMA_VERSION, configHash, res.data, res.usage],
      ),
    );
    console.log(`stored ${p.id} → model ${res.modelId}, validator: ${check.status}, tokens ${res.usage?.total_tokens ?? "?"}`);
  }
  console.log(`done. total tokens this run: ${tokens}. Multiply by your provider's current published rates to estimate cost.`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => getPool().end());
