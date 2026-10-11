# Contribution log

Keep this log honest and dated. Judges and mentors will ask who decided what. Add your
own entries as you review, change, and present the project. Never backdate entries or
inflate participant counts.

## How this codebase was produced

| Date | Who | What |
|---|---|---|
| 2026-10-10 | Student (project owner) | Wrote the project plan (*Reasoning Lab — Architecture and Plan*) and the development prompt: the research question, requirements, stack, screens, data model, acceptance tests. |
| 2026-10-10/11 | AI coding assistant (Claude, Anthropic), from the student’s prompt | Implemented the first working version in this repository: schema and policies, problem seeds and validators, evaluation pipeline, UI, tests, scripts, analysis and docs. Every commit from this session carries a `Co-Authored-By: Claude` trailer. |
| _next_ | Student | Review every file in `docs/` and the architecture choices; run the demo locally; record decisions you agree or disagree with below. |
| _next_ | Independent reviewer | Content review per `docs/review-checklist.md`. |
| _next_ | Mentor | Review the protocol and analysis plan before any pilot. |

## Decisions made during the build (for the student to confirm or change)

These were reasonable, reversible defaults chosen when the prompt left room. You should be able to explain or overturn each one.

1. **Server talks to Postgres directly** (with `SET LOCAL ROLE authenticated` and JWT claims) rather than through supabase-js queries. One code path works locally and on Supabase, and row-level security is enforced on server reads too.
2. **A `private` schema** for keys, baselines, jobs and study configuration, instead of relying on RLS policies alone.
3. **The submit transaction lives in SQL** (`submit_first_response`) so ownership, locking, the uniqueness of the submission and its job, and idempotency are guaranteed by the database.
4. **Answer rules as data** (a small rule language), checked by enumerating every possible answer, rather than hard-coded answers.
5. **Matched variants generated from one family file**, so the with-constraint and without-constraint versions cannot drift apart.
6. **Demo mode uses hand-written simulated baselines** stored with `source = 'simulated_demo'`. Some are deliberately wrong so every outcome can be demonstrated. They are filtered out of research views by the database.
7. **A rule-based demo comparator** (keyword cues from each rubric), so the comparison works with no API key. It is labelled as keyword matching.
8. **Text layout shared by human and AI explanations** (same headings), so the comparator cannot tell them apart by structure, and so quote offsets are reproducible.
9. **Alternatives are counted by the server** from verified quotes, merging paraphrases and fragments.
10. **Confidence is optional** and shown as “Not reported” until the slider is moved.
11. **Insights only from approved releases**, with a minimum cell of 5.
12. **Zod 3.25** rather than Zod 4, because the pinned OpenAI SDK declares a Zod 3 peer dependency. **Next 15.5** rather than 16, as the well-understood stable line.

## Your own notes

_Add what you changed, why, and what you learned. Include pilot observations and dates._
