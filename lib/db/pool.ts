import "server-only";
import { Pool, type PoolClient } from "pg";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";

declare global {
  // eslint-disable-next-line no-var
  var __rlPool: Pool | undefined;
}

export function getPool(): Pool {
  if (!globalThis.__rlPool) {
    const e = env();
    globalThis.__rlPool = new Pool({
      connectionString: e.DATABASE_URL,
      max: e.DATABASE_POOL_MAX,
      ssl: e.DATABASE_SSL ? { rejectUnauthorized: true } : undefined,
      idleTimeoutMillis: 10_000,
      statement_timeout: 15_000,
    });
  }
  return globalThis.__rlPool;
}

export type Db = PoolClient;

/** Map our custom SQLSTATEs (raised by migrations) to HTTP-friendly errors. */
export function mapDbError(err: unknown): unknown {
  const code = (err as { code?: string })?.code;
  switch (code) {
    case "RL401": return new AppError(401, "not_authenticated", "Please start a session first.");
    case "RL404": return new AppError(404, "not_found", "Attempt not found.");
    case "RL409": return new AppError(409, "already_locked", "This attempt is already submitted.");
    case "RL503": return new AppError(503, "baseline_unavailable", "This challenge is not ready for comparison yet. Your draft is still saved on this device.");
    case "RL422":
    case "RL423": return new AppError(409, "immutable", "That change is not allowed.");
    case "23505": return new AppError(409, "duplicate", "That record already exists.");
    case "23514": return new AppError(400, "invalid_input", "Some input is outside the allowed limits.");
    default: return err;
  }
}

async function tx<T>(setup: (c: PoolClient) => Promise<void>, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    await setup(client);
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw mapDbError(err);
  } finally {
    client.release();
  }
}

/**
 * Run queries as the participant, with row-level security enforced by Postgres.
 * Mirrors how Supabase's Data API applies a user's JWT: role `authenticated`
 * plus `request.jwt.claims`, both transaction-local so pooled connections are safe.
 */
export function withUser<T>(userId: string, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  return tx(async (c) => {
    await c.query("set local role authenticated");
    await c.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)", [
      JSON.stringify({ sub: userId, role: "authenticated" }),
      userId,
    ]);
  }, fn);
}

/** Privileged server transaction. Callers MUST re-check ownership themselves. */
export function withService<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  return tx(async () => {}, fn);
}

/** Run as the public `anon` role — exactly what an unauthenticated browser could read. */
export function withAnon<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  return tx(async (c) => {
    await c.query("set local role anon");
  }, fn);
}
