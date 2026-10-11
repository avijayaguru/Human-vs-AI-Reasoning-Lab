import "./_env";
/**
 * Seeds reviewed problems and (for demo study versions) the simulated demo baselines.
 *   npm run db:seed
 * Real model baselines are generated separately: npm run baselines:generate && npm run study:freeze
 */
import { Client } from "pg";
import { seedProblems, seedSimulatedBaselines } from "@/lib/problems/seed-core";

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL ?? "postgresql://postgres@localhost:54329/reasoning_lab" });
  await client.connect();
  const studyVersion = process.env.STUDY_VERSION ?? "demo-2026-10";
  try {
    await client.query("begin");
    await seedProblems(client);
    await seedSimulatedBaselines(client, studyVersion);
    await client.query("commit");
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
