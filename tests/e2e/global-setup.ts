import { Client } from "pg";
import { migrate } from "../../scripts/migrate";
import { seedProblems, seedSimulatedBaselines } from "../../lib/problems/seed-core";

export default async function globalSetup() {
  const url = process.env.E2E_DATABASE_URL ?? "postgresql://postgres@localhost:54329/reasoning_lab_e2e";
  await migrate(url, { reset: true, localShim: true, quiet: true });
  const c = new Client({ connectionString: url });
  await c.connect();
  await seedProblems(c, { quiet: true });
  await seedSimulatedBaselines(c, "demo-2026-10", { quiet: true });
  await c.end();
}
