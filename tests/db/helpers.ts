/**
 * Database test harness: a disposable local Postgres database with the real
 * migrations, the local Supabase shim, and the reviewed seeds.
 * Requires `npm run db:local:start` (tests are skipped with a clear message otherwise).
 */
import crypto from "node:crypto";
import { Client } from "pg";

export const TEST_DB_URL = process.env.TEST_DATABASE_URL ?? "postgresql://postgres@localhost:54329/reasoning_lab_test";

export function configureTestEnv(extra: Record<string, string> = {}) {
  Object.assign(process.env, {
    NODE_ENV: "test",
    DATABASE_URL: TEST_DB_URL,
    APP_MODE: "demo",
    STUDY_VERSION: "demo-test",
    AUTH_PROVIDER: "local",
    AI_PROVIDER: "mock",
    SYNC_EVALUATION_TIMEOUT_MS: "0",
    MAX_ATTEMPTS_PER_DAY: "500",
    ...extra,
  });
}

export async function dbAvailable(): Promise<boolean> {
  const c = new Client({ connectionString: TEST_DB_URL, connectionTimeoutMillis: 2000 });
  try {
    await c.connect();
    await c.end();
    return true;
  } catch {
    return false;
  }
}

export async function resetDatabase() {
  const { migrate } = await import("@/scripts/migrate");
  await migrate(TEST_DB_URL, { reset: true, localShim: true, quiet: true });
  const { seedProblems, seedSimulatedBaselines } = await import("@/lib/problems/seed-core");
  const c = new Client({ connectionString: TEST_DB_URL });
  await c.connect();
  await seedProblems(c, { quiet: true });
  await seedSimulatedBaselines(c, "demo-test", { quiet: true });
  await c.end();
}

export async function raw<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: TEST_DB_URL });
  await c.connect();
  try {
    return (await c.query(sql, params)).rows as T[];
  } finally {
    await c.end();
  }
}

/** Run SQL exactly as a browser holding this user's JWT could via the Data API. */
export async function asBrowser<T = any>(userId: string | null, sql: string, params: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: TEST_DB_URL });
  await c.connect();
  try {
    await c.query("begin");
    if (userId) {
      await c.query("set local role authenticated");
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: "authenticated" })]);
    } else {
      await c.query("set local role anon");
    }
    const r = await c.query(sql, params);
    await c.query("rollback");
    return r.rows as T[];
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}

export async function newParticipant(research = false): Promise<string> {
  const id = crypto.randomUUID();
  await raw("insert into auth.users (id) values ($1)", [id]);
  const { createParticipant } = await import("@/lib/privacy/service");
  await createParticipant(id, { ai_processing: true, research_reuse: research });
  return id;
}

export const sampleSubmission = (final_answer: { fields: Record<string, string> } | { selected: string[] }, key: string = crypto.randomUUID()) => ({
  final_answer,
  main_approach: "Poetry can't be on Wednesday and Chess must be before Poetry, so Poetry is Tuesday and Chess Monday. Robotics cannot meet on Monday so it takes Wednesday.",
  alternatives: "I also tried Poetry on Monday but nothing could come before it." as string | null,
  assumptions: "Each club needs exactly one afternoon." as string | null,
  confidence: 80 as number | null,
  idempotency_key: key.replace(/[^A-Za-z0-9_-]/g, ""),
});
