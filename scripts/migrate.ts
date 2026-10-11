import "./_env";
/**
 * Applies supabase/migrations/*.sql in filename order, once each, recording them in
 * app_meta.schema_migrations. For hosted Supabase you may instead use
 * `supabase db push`; both apply the same files.
 *
 *   npm run db:migrate                      # uses DATABASE_URL
 *   npm run db:migrate -- --local-shim      # local Postgres only: also applies the Supabase shim
 *   npm run db:migrate -- --reset --local-shim   # local only: drop & recreate everything
 */
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";

const args = new Set(process.argv.slice(2));
const url = process.env.DATABASE_URL ?? "postgresql://postgres@localhost:54329/reasoning_lab";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);

export async function migrate(databaseUrl = url, opts: { localShim?: boolean; reset?: boolean; quiet?: boolean } = {}) {
  const local = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(databaseUrl);
  if ((opts.localShim || opts.reset) && !local) throw new Error("--local-shim and --reset are only allowed against a localhost database");
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    if (opts.reset) {
      await client.query("drop schema if exists public cascade; drop schema if exists private cascade; drop schema if exists app_meta cascade; drop schema if exists auth cascade; create schema public;");
    }
    if (opts.localShim) {
      await client.query(fs.readFileSync(path.join(process.cwd(), "supabase/local/000_supabase_shim.sql"), "utf8"));
    }
    await client.query("create schema if not exists app_meta; create table if not exists app_meta.schema_migrations (name text primary key, applied_at timestamptz not null default now());");
    await client.query("revoke all on schema app_meta from public");
    const dir = path.join(process.cwd(), "supabase/migrations");
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    for (const file of files) {
      const done = await client.query("select 1 from app_meta.schema_migrations where name = $1", [file]);
      if (done.rowCount) continue;
      await client.query("begin");
      try {
        await client.query(fs.readFileSync(path.join(dir, file), "utf8"));
        await client.query("insert into app_meta.schema_migrations (name) values ($1)", [file]);
        await client.query("commit");
        if (!opts.quiet) console.log(`applied ${file}`);
      } catch (e) {
        await client.query("rollback");
        throw new Error(`Migration ${file} failed: ${(e as Error).message}`);
      }
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1]?.endsWith("migrate.ts")) {
  migrate(url, { localShim: args.has("--local-shim") && isLocal, reset: args.has("--reset") })
    .then(() => console.log("migrations up to date"))
    .catch((e) => {
      console.error(e.message);
      process.exit(1);
    });
}
