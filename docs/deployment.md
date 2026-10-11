# Deployment and operations

Nothing in this repository has been deployed, and no money has been spent. Everything
below that touches a hosted service is a set of steps for the project owner to run with
their own accounts. Check current plan limits and terms on each provider’s site before
relying on them. No limits or prices are quoted here.

## 1. Environments

| Environment | Database | Auth | AI | Purpose |
|---|---|---|---|---|
| Local / demo | local Postgres (`npm run setup:local`) + local Supabase shim | `local` signed cookie | `mock` (rule-based demo comparator, simulated baselines) | development, demos, CI |
| Staging | **separate** Supabase project | Supabase anonymous sign-in | `openai` with staging key and low budget | end-to-end checks with real services |
| Production | **separate** Supabase project | Supabase anonymous sign-in | `openai` with production key, budget alerts | pilot and study |

Never share secrets, databases, or API keys between staging and production.

## 2. Local development and mock mode

```bash
npm ci
cp .env.example .env.local && echo "SESSION_SECRET=$(openssl rand -hex 32)" >> .env.local
npm run setup:local      # Postgres on :54329 (no Docker), migrations, shim, seeds
npm run dev
```

`supabase/local/000_supabase_shim.sql` recreates only what the migrations need:
- roles `anon`, `authenticated` and `service_role`;
- `auth.users` and `auth.uid()`;
- Supabase’s permissive default grants, so tests prove the migrations revoke them.

**Never apply the shim to a Supabase project.**

If you prefer the official local stack, `supabase start` (needs Docker) also works. Point
`DATABASE_URL` at its database and run `npm run db:migrate && npm run db:seed` without the shim.

## 3. Staging and production setup

1. **Create the Supabase project** (one each for staging and production).
   - Authentication → enable **anonymous sign-ins**.
   - Enable **CAPTCHA protection** (Turnstile or hCaptcha) and review the anonymous sign-in rate limits. Anonymous sign-in is open to anyone, so this is the main abuse protection. The app also limits new guests per IP (`MAX_GUESTS_PER_IP_PER_HOUR`, per instance, best effort) and attempts per guest per day (`MAX_ATTEMPTS_PER_DAY`).
   - To pass a CAPTCHA token, add the widget to `components/start-challenge.tsx` and send `captcha_token`. `/api/session` already forwards it to `signInAnonymously`.
2. **Apply migrations** in filename order:
   - `20261010000100_core_schema.sql`
   - `20261010000200_security.sql`
   - `20261010000300_functions.sql`

   Use either `DATABASE_URL=<direct connection> npm run db:migrate` (tracked in `app_meta.schema_migrations`) or `supabase db push`. Use one method consistently.
3. **Verify role membership.** The server runs participant queries as `SET LOCAL ROLE authenticated`. Check:
   ```sql
   select pg_has_role('postgres', 'authenticated', 'member'), pg_has_role('postgres', 'anon', 'member');
   ```
   If either is false, run `grant authenticated, anon to postgres;`.
4. **Verify the Data API exposure.** Only `public` should be exposed (Settings → API → exposed schemas). `private` and `app_meta` must not be listed.
5. **Seed:** `DATABASE_URL=... STUDY_VERSION=study-v1 npm run db:seed`. This inserts the problems. Simulated baselines are inserted but never selected for non-demo versions.
6. **Independent review:** a human reviewer works through `docs/review-checklist.md`, sets `independent_review.status = "approved"` in each seed file, and you publish those as **new versions** (published versions are immutable). Study mode only offers independently reviewed versions.
7. **Baselines:** `npm run baselines:generate -- --dry-run` (inspect the payload), then `npm run baselines:generate`, then `STUDY_VERSION=study-v1 npm run study:freeze`.
8. **Host the app** (for example, Vercel with a Git integration).
   - Set the environment variables from `.env.example`: `APP_MODE=study`, `AUTH_PROVIDER=supabase`, `DATABASE_SSL=true`, and `DATABASE_URL` = the Supabase pooler (transaction mode) URL.
   - `OPENAI_API_KEY`, `SUPABASE_SECRET_KEY`, `ADMIN_TOKEN`, `CRON_SECRET` and `EXPORT_SALT` are server-only. Never prefix them with `NEXT_PUBLIC_`.
9. **Schedule the worker.** `vercel.json` calls `/api/admin/jobs/run` (protected by `CRON_SECRET`). Check how often your plan allows cron jobs to run. If it only allows daily runs, use an external scheduler or run `npm run worker:once` as needed. Participants can also press “Try again”.
10. **Schedule retention.** Run `npm run retention:purge` daily, for example from a scheduled CI job with the production `DATABASE_URL` stored as a secret.
11. **Smoke test with two independent browsers:** solve, lock, view the result, confirm the second user gets 404, withdraw, and delete.

## 4. Release checklist (run before every deploy)

```bash
npm ci
npm run typecheck
npm test                 # needs local Postgres (npm run db:local:start)
npm run build
npm run test:e2e
```

Then, on staging:
- test an AI refusal, invalid JSON, a provider timeout (set `AI_TIMEOUT_MS=1000`), a rate limit, and queue recovery (`worker:once`);
- measure latency and token usage on a handful of attempts.

## 5. Monitoring

- **Logs** are structured JSON with event names only (`evaluation_ready`, `evaluation_failed`, `api_unhandled`, `ai_budget_exhausted` and so on). They never include participant text or keys. Alert on repeated `evaluation_failed` and on any `api_unhandled`.
- **Queue health:**
  ```sql
  select status, count(*) from private.evaluation_jobs group by 1;
  ```
  Investigate `dead` jobs, and `running` jobs whose lease has expired.
- **Disputes:**
  ```sql
  select count(*) from public.feedback where kind = 'dispute' and status = 'open';
  ```
- **Spend:**
  - Set usage limits and alerts in the provider dashboard.
  - The app stops comparator calls once `AI_DAILY_TOKEN_BUDGET` is reached.
  - Token usage per evaluation and per baseline is stored, including reasoning tokens where the API reports them.

## 6. Backups, retention and deletion

- Supabase takes automated backups according to the plan, and point-in-time recovery is a paid add-on. Check what your plan includes.
- Rehearse a restore into a scratch project before the pilot.
- Deletion removes live rows immediately. Backups keep deleted data until they expire. This is documented in the privacy notice.
- Withdrawal excludes data from unpublished aggregates and exports straight away. Already-approved public releases are not changed automatically. Document any such release in the study report.

## 7. Rollback

- **App:** redeploy the previous tagged release.
- **Schema:** use forward fixes only. Write a new migration that undoes or repairs a change. Never edit an applied migration.
- **Content:** published problem versions and keys are immutable (enforced by triggers). Publish a corrected version and retire the old one with `status = 'retired'`.

## 8. Capacity and budget planning

- **Workload:** 300 people × 5 tasks = 1,500 attempts → 1,500 comparator calls. Add 16 baseline calls (one per problem version, including matched variants) and bounded retries (at most `EVALUATION_MAX_ATTEMPTS` per attempt).
- **Estimate cost:** run 10–20 staging attempts, read `token_usage` from `public.evaluations` (input, output, and reasoning tokens), and multiply by the provider’s current published rates. Add hosting and database costs from the current plan pages.
- No free-tier promises or prices are made here.
- **Connections:** `DATABASE_POOL_MAX` is per server instance. Use the Supabase pooler and keep the total below the plan’s connection limit.
- **Function duration:** submit and retry wait up to `SYNC_EVALUATION_TIMEOUT_MS` (default 8 s; `maxDuration` 30 s). Check your host’s limits. Unfinished work stays queued.

## 9. Tested versions

Tested on 10–11 October 2026 with Node 22.22.0, npm 10.9.4, PostgreSQL 16.15, Chromium 1194 (Playwright 1.56.0), Python 3 with pandas 3.0.5 and numpy 2.5.3. Exact versions are pinned in `package-lock.json` (`save-exact`).

`.npmrc` sets `legacy-peer-deps=true`. Without it, npm 10.9’s resolver crashes on vitest 4.1’s optional browser peer dependencies. `package.json` overrides Next’s bundled PostCSS to 8.5.29 so that `npm audit` reports 0 vulnerabilities. Next 15.5.27 is the latest 15.x line; moving to Next 16 is a deliberate, separate upgrade.

## Dependencies and licences

| Package | Version | Licence |
|---|---|---|
| next | 15.5.27 | MIT |
| react, react-dom | 19.1.1 | MIT |
| @supabase/ssr, @supabase/supabase-js | 0.7.0, 2.57.4 | MIT |
| openai | 5.23.2 | Apache-2.0 |
| pg | 8.16.3 | MIT |
| zod | 3.25.76 | MIT |
| jose | 6.1.0 | MIT |
| recharts | 2.15.4 | MIT |
| @radix-ui/* (alert-dialog, label, slider, slot, switch, tabs) | 1.x / 2.x | MIT |
| lucide-react | 0.544.0 | ISC |
| class-variance-authority | 0.7.1 | Apache-2.0 |
| clsx, tailwind-merge, server-only | — | MIT |
| tailwindcss, @tailwindcss/postcss | 4.1.13 | MIT |
| @fontsource/atkinson-hyperlegible, @fontsource-variable/fraunces | 5.2.x | OFL-1.1 (fonts) |
| typescript | 5.9.3 | Apache-2.0 |
| vitest | 4.1.11 | MIT |
| @playwright/test | 1.56.0 | Apache-2.0 |
| tsx | 4.20.5 | MIT |
| Python: pandas, numpy | 3.0.5, 2.5.3 | BSD-3-Clause |

Transitive dependencies include MPL-2.0, BlueOak, CC-BY-4.0 (`caniuse-lite` data), and LGPL-3.0 (`@img/sharp-libvips`, an optional dependency of Next’s image optimizer). Review these before any redistribution.

**Not added:**
- chess.js and a board component (planned).
- Stockfish: its GPL licence must be evaluated before it is bundled.
- KaTeX: deferred until math tasks exist.
