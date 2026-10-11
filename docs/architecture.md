# Reasoning Lab — architecture

Reasoning Lab lets a person solve a problem and record their answer and explanation
**before** they see an independent AI explanation, then shows — with exact quotes —
where the two explanations agree, differ, or leave something unstated.

Bounded research question: *For these tasks, these participating users, and this
specified model, when does a human response succeed while the AI response fails, and
when does the reverse happen?* The system observes **submitted explanations only**. It
does not measure intelligence, all AI systems, or hidden reasoning.

## 1. The core flow (vertical slice)

```
Browser                      Next.js server                              Postgres (Supabase)
───────                      ──────────────                              ───────────────────
Start as guest  ──POST /api/session──▶ create pseudonymous user ───────▶ auth.users, participants,
 (consent)                                                                consent_events
Pick challenge ──POST /api/attempts──▶ choose variant + arm (server) ──▶ attempts (DRAFT)
Solve (draft saved in localStorage only)
Submit ─────────POST /api/attempts/:id/submit (idempotency key)
                     │  Zod validation, size limits, quota
                     └─▶ submit_first_response()  ── one transaction, as the user ──▶
                           • ownership via auth.uid() + row lock
                           • INSERT first_submissions (unique per attempt, immutable)
                           • attempts: DRAFT→SUBMITTED, bind frozen baseline
                           • INSERT evaluation_jobs (unique per attempt)
                     ┌─ short synchronous evaluation attempt (bounded by timeout) ─┐
                     │ claim job (lease) → validator(human) + validator(AI)       │
                     │ → comparator(A/B blinded) → evidence checks → evaluations  │
                     └─ failure ⇒ EVALUATION_FAILED, job retried later; text kept ┘
Results ───────GET /api/attempts/:id/result──▶ 409 until locked; then owner-only reveal
```

States: `DRAFT → SUBMITTED → EVALUATING → READY | EVALUATION_FAILED`, and
`EVALUATION_FAILED → EVALUATING` on retry. A database trigger forbids every other
transition, so nothing can return to `DRAFT` and unlock a first response.

## 2. Three separate evaluators

| Role | Sees | Never sees | Output |
|---|---|---|---|
| **Solver** (offline, before participants) | public statement, facts, constraints, answer format | participant text, answer key, rubric | final answer + concise explanation, stated alternatives/assumptions, cited constraint IDs, uncertainty. Labelled “AI explanation”. |
| **Validator** (deterministic code) | both final answers, reviewed rules/key | explanations | per-constraint pass/fail; `correct` / `incorrect` / `unverified` |
| **Comparator** (rule-based in demo, model in live mode) | rubric + two anonymised explanations in random A/B order | which side is human, objective correctness | findings with dimension, status (`explicit`, `contradicted`, `not_stated`, `unclear`), exact excerpts |

The server checks every comparator finding: each quote must be an exact substring of
the side it is attributed to (offsets are recomputed by the server), `not_stated`
findings may not carry quotes, constraint IDs must exist, and numbers in observations
must appear in the quoted evidence. Counts of alternatives are computed by the server
from validated quotes, de-duplicating paraphrases — never taken from the model.

## 3. Where data lives and who can read it

| Schema.table | Browser (anon/authenticated) | Notes |
|---|---|---|
| `public.problem_versions` | read published rows (selected columns) | immutable once published |
| `public.attempts`, `first_submissions`, `evaluations`, `revisions`, `feedback`, `consent_events`, `participants` | read **own rows only** (RLS) | no INSERT/UPDATE/DELETE grants at all |
| `public.published_aggregates` | read `approved` rows only | reviewed releases; small cells suppressed |
| `private.private_problem_keys`, `ai_baselines`, `study_baseline_selection`, `evaluation_jobs`, `review_decisions` | **no access** (no schema USAGE) | not exposed by the Data API |

The server talks to Postgres directly (`pg`). Participant-scoped queries run inside a
transaction with `SET LOCAL ROLE authenticated` and the user's JWT claims — exactly how
Supabase's Data API applies RLS — so policies are enforced even on server code paths.
Privileged steps (evaluation, seeding, exports) use the server connection and re-check
ownership in code. Secrets never reach the client: data modules import `server-only`.

## 4. Modes

| | `APP_MODE=demo` (default, no credentials) | `APP_MODE=study` |
|---|---|---|
| Auth | local signed guest cookie (`AUTH_PROVIDER=local`) or Supabase anonymous sign-in | Supabase anonymous sign-in |
| AI baseline | **simulated**, hand-written, labelled on screen | precomputed by the configured solver model, frozen per study version |
| Comparator | deterministic rule-based extractor (labelled) | configured model via OpenAI Structured Outputs |
| Research use | never counted | only consented, first-exposure, model-baseline attempts |

## 5. File map

```
app/                         Next.js App Router
  page.tsx                   Home (“Think first. Compare second.”)
  challenges/                Library with filters; coming-soon categories
  attempts/[id]/             Solve workspace (DRAFT) or Results (locked) — dynamic, no-store
  insights/                  Approved aggregates only
  activity/                  My activity, research preference, withdraw, delete
  privacy/                   Versioned plain-language notice
  api/                       Route handlers (see §6)
components/                  UI (shadcn-style primitives in components/ui)
lib/auth/                    Session providers (local guest cookie, Supabase anonymous)
lib/db/                      pg pool, withUser()/withService() transaction helpers, queries
lib/ai/                      Provider adapter (mock/OpenAI), solver + comparator prompts & schemas
lib/evaluation/              Validator engine, evidence checks, comparator orchestration, job runner
lib/problems/                Content schemas (Zod), seed loader, public projection
lib/privacy/                 Consent, withdrawal, deletion, retention
lib/research/                Eligibility, aggregates with small-cell suppression, exports
content/problems/            12 original problem families (16 versions incl. matched variants)
content/simulated-baselines/ Demo-only hand-written “AI” explanations (labelled as simulated)
supabase/migrations/         Schema, RLS/privileges, integrity functions
supabase/local/              Local-only Supabase shim for tests (never applied to Supabase)
scripts/                     migrate, seed, generate baselines, freeze study, worker, exports
tests/unit, tests/db, tests/e2e   Vitest (validators, services, policies) and Playwright journeys
analysis/                    Python + pandas research scripts and data dictionary
docs/                        architecture, protocol, rubric, privacy notice, deployment, demo script
```

## 6. Endpoints

| Method & path | Purpose | Auth |
|---|---|---|
| `POST /api/session` | start a guest session with consent choices | none → creates guest |
| `GET /api/problems` | public catalogue fields only | none |
| `POST /api/attempts` | assign version, arm, exposure | guest |
| `POST /api/attempts/:id/submit` | validate, lock atomically, enqueue, try evaluation | owner |
| `GET /api/attempts/:id/result` | 409 before lock; pending/failed status or the owner's revealed result | owner |
| `POST /api/attempts/:id/retry` | bounded re-run of a failed evaluation (never unlocks) | owner |
| `POST /api/attempts/:id/revision` | separate post-reveal answer | owner |
| `POST /api/attempts/:id/feedback` | dispute or flag a finding | owner |
| `GET /api/insights` | approved aggregates only | none |
| `POST /api/privacy/research` | grant or decline research reuse | guest |
| `POST /api/privacy/withdraw` | withdraw from research use | guest |
| `DELETE /api/privacy/data` | delete the participant's data and session | guest |
| `POST /api/admin/jobs/run` | process due evaluation jobs (cron) | `ADMIN_TOKEN` |
| `GET /api/admin/export` | de-identified eligible export | `ADMIN_TOKEN` |

## 7. Design choices worth defending

- **Database-enforced locking.** The lock is a single SQL function that row-locks the
  attempt, so two simultaneous submits serialise; unique constraints on
  `first_submissions.attempt_id` and `evaluation_jobs.attempt_id` are a second barrier,
  and the idempotency key makes a retried request return the original result.
- **Private schema rather than only policies.** A forgotten policy on a public table
  could leak keys; a schema the browser roles cannot even `USAGE` cannot.
- **Rule engine instead of hard-coded answers.** Constraints are data. Tests enumerate
  every possible answer and confirm the reviewed key equals what the rules accept, so
  alternative valid answers are accepted automatically.
- **Simulated baselines are a different `source`.** The research view filters on
  `source = 'model'`, so demo content cannot leak into results even by mistake.
- **No arbitrary code execution.** Debugging tasks use reviewed multiple-choice patches.
  Patches are executed only in tests, and only author-written code.
- **Synchronous-with-fallback evaluation.** The submit request tries to finish the job
  within a short timeout; anything unfinished stays in a durable queue processed by a
  cron-triggered worker. Nothing depends on work continuing after a serverless response.
