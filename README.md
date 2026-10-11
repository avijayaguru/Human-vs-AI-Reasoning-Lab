# Reasoning Lab

**Think first. Compare second.** Solve a short problem, explain your approach, and lock
your first response. Then compare your explanation with an independent AI explanation.
You see what each one stated, quoted word for word, and a rule-based check of both answers.

This is a hackathon MVP that is built to grow into a reproducible human–AI comparison
study. The bounded research question is:

> For these tasks, participating users, and this specified model, when does a human
> response succeed while the AI response fails, and when does the reverse happen?

It does **not** measure overall human intelligence, all AI systems, or hidden reasoning.
It compares *submitted explanations* only. “Not stated” is never treated as “didn’t think of it”.

---

## What works today

| Area | Status |
|---|---|
| Guest sessions (pseudonymous), with separate consent for AI processing and optional research use | ✅ local signed cookie; Supabase anonymous sign-in implemented (needs credentials to test) |
| 12 original problem families (4 logic, 4 debugging, 4 community planning). Community tasks have matched with/without-constraint variants (16 versions in total) | ✅ every key verified by deterministic tests; **independent human review still pending** |
| Challenge library with filters, duration estimates, and coming-soon math/chess/ethics categories (no fake solve buttons) | ✅ |
| Solve workspace: answer, main approach, optional alternatives/assumptions, optional confidence, local draft autosave, offline state | ✅ |
| Atomic, idempotent lock of the first response, with one evaluation job and the frozen baseline bound in the same transaction | ✅ database function and constraints |
| Deterministic validator, applying the same rules to the human and the AI answer and accepting every valid alternative answer | ✅ |
| Comparator: blinded A/B order, every quote checked against the text, alternatives de-duplicated by the server | ✅ rule-based demo comparator; OpenAI comparator implemented (needs a key to run live) |
| Results: answer check, what you noticed, what the AI added, requirement table, highlighted side-by-side evidence, disputes, revisions | ✅ |
| Failure handling: pending, timeout, retry, and dead states; the response is never unlocked | ✅ leased job queue + cron worker endpoint |
| Insights from approved aggregates only, with small-cell suppression; empty state shows no invented numbers | ✅ |
| My activity: attempts, research toggle, withdraw, delete everything | ✅ |
| Admin de-identified export, Python analysis, data dictionary | ✅ tested on synthetic data and a test-database export |

**Demo mode (the default) needs no credentials.** In demo mode the AI explanations are
hand-written simulations, labelled as such on every screen, stored with
`source = 'simulated_demo'`, and excluded from every research view, export and aggregate.

---

## Run it locally

Requirements: Node 20.18+ (tested on 22.22), PostgreSQL 16 binaries (`initdb`, `pg_ctl`, `psql`),
and Python 3.10+ with pandas for the analysis scripts. Docker is **not** required.

```bash
npm ci
cp .env.example .env.local          # defaults run demo mode
echo "SESSION_SECRET=$(openssl rand -hex 32)" >> .env.local
npm run setup:local                 # starts Postgres on :54329, applies migrations + local Supabase shim, seeds
npm run dev                         # http://localhost:3000
```

Run the checks:

```bash
npm run typecheck
npm test                            # Vitest: seed keys, validators, AI-safety and database/RLS tests
npm run build && npm run test:e2e   # Playwright: leak, ownership, duplicates, keyboard, mobile, privacy
python3 analysis/make_synthetic.py && python3 analysis/analyze.py analysis/out/synthetic.csv
```

Other commands:

| Command | What it does |
|---|---|
| `npm run db:local:reset` | wipe and recreate the local cluster |
| `npm run worker:once` | process due evaluation jobs (the manual retry worker) |
| `npm run baselines:generate -- --dry-run` | print exactly what the solver model receives |
| `npm run baselines:generate` / `npm run study:freeze` | live mode: precompute and freeze model baselines |
| `npm run insights:build [-- --approve <id> --by <code>]` | draft and approve an aggregate release |
| `npm run export:research` | de-identified CSV/JSON export plus a completion funnel |
| `npm run retention:purge -- --dry-run` | show text due for retention redaction |

Deploying to Supabase and Vercel is covered in [`docs/deployment.md`](docs/deployment.md).

---

## Where to read more

- [`docs/architecture.md`](docs/architecture.md): flow, data boundaries, file map, endpoints, design choices
- [`docs/protocol.md`](docs/protocol.md): hypotheses, metrics, assignment, exclusions, limitations
- [`docs/evaluation-rubric.md`](docs/evaluation-rubric.md): validator, comparator, and evidence rules
- [`docs/privacy-notice.md`](docs/privacy-notice.md): the versioned participant notice
- [`docs/deployment.md`](docs/deployment.md): staging, production, migrations, monitoring, rollback, budget
- [`docs/demo-script.md`](docs/demo-script.md): a three-minute demo
- [`docs/review-checklist.md`](docs/review-checklist.md): what a human reviewer must check before recruitment
- [`docs/contribution-log.md`](docs/contribution-log.md): who did what, including AI assistance
- [`analysis/DATA_DICTIONARY.md`](analysis/DATA_DICTIONARY.md): every export column
- [`CONTENT_PROVENANCE.md`](CONTENT_PROVENANCE.md): where problem content came from, and its licence

## Licence

Code: MIT ([`LICENSE`](LICENSE)). Problem content and simulated demo baselines: CC BY 4.0.
See [`CONTENT_PROVENANCE.md`](CONTENT_PROVENANCE.md). Third-party licences are listed in
[`docs/deployment.md`](docs/deployment.md#dependencies-and-licences). Re-check them before any release.
