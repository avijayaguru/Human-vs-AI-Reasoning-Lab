# Evaluation rubric and rules

Version: `rubric-2026-10-a` (stored on every evaluation). There are three independent
roles, and none of them grades another.

## 1. Validator: is the answer acceptable? (deterministic)

`lib/evaluation/validate.ts`. The **same function** checks the human answer and the AI
answer against the reviewed rules in `private.private_problem_keys`. The AI is never used
as ground truth.

| Engine | Used by | How it decides |
|---|---|---|
| `rules` | logic, community | Each public requirement ID maps to one or more rules: distinctness, allowed values, before/immediately-before/not-adjacent, stock limits, attribute thresholds, budget sums, “at least one selection has X”. An answer is correct if **every** rule passes. Every valid answer is accepted. Tests enumerate all possible answers to confirm the reviewed solution set. |
| `answer_key` | debugging | Matches any reviewed accepted (line, fix) pair. Tests run each patch option against reviewed test cases to confirm which fixes work. **Participant code is never executed.** |

Outcomes:
- `correct`
- `incorrect`, with the failing requirement IDs
- `unverified`: the answer cannot be interpreted (for example, an unknown option). This is never counted as wrong by default.

Preferences such as “cheapest” are shown as notes and are not graded.

## 2. Comparator: what did each explanation state?

The comparator receives:
- the public problem statement and requirement list;
- the rubric dimensions and anchors;
- two anonymised explanations labelled **A** and **B**, in random order (the mapping is stored).

It never sees which side is human, the answer key, or the validator results.

| Dimension | Operational definition | Guard |
|---|---|---|
| Requirements (`constraints`) | A sentence that refers to a reviewed requirement ID, quoted | One finding per requirement per side; the requirement ID must exist |
| Alternatives | Distinct candidate actions written down, each quoted | The server counts them; paraphrases and fragments of an option already counted are merged |
| Assumptions | Explicitly stated assumptions | A quote is required for `explicit` |
| Edge cases | Named exceptional inputs or situations | Tests that were not run are not invented |
| Trade-offs | Reasons to prefer one option over another, or stakeholders | No moral winner is declared |

Anchors (for reviewers): **0** = not stated · **1** = mentioned · **2** = applied (used to rule an option in or out).

Statuses: `explicit` · `contradicted` · `not_stated` · `unclear`.

## 3. Evidence checks on every comparator output

`lib/evaluation/evidence.ts` runs on rule-based and model output alike. A finding is
**dropped and counted** (never repaired) if:

1. its excerpt is not an exact substring of the side it is attributed to (`invented_excerpt`). Offsets are always recomputed by the server;
2. it is `not_stated` but carries a quote, or it is `explicit`/`contradicted` without one;
3. the quote is boilerplate (only headings) or comes from the generated “Final answer” line;
4. the requirement ID is unknown, or a requirement finding has no requirement ID;
5. the observation claims a mental state (“forgot”, “didn’t consider”, “thought”…);
6. the observation contains a number that is not in its own quote (`unsupported_number`);
7. it duplicates an earlier finding for the same side, dimension, and requirement.

If **no** finding survives, the comparison fails (`no_verifiable_findings`). It is never
shown as an empty success. Refusals, incomplete responses, invalid JSON, schema
violations, timeouts, and rate limits each produce an explicit failure code. The job
retries with backoff up to `EVALUATION_MAX_ATTEMPTS`, and the first response stays locked.

## 4. Demo comparator

In demo mode, `lib/evaluation/rule-comparator.ts` matches reviewed cue words from each
task’s rubric and quotes the containing sentence. It is labelled on screen as keyword
matching. It can miss paraphrases and cannot detect contradictions. Its findings go
through the same evidence checks.

## 5. Review states

- `automated_provisional`: the default.
- `disputed`: a participant flagged a finding.
- `human_confirmed` / `human_corrected`: recorded in `private.review_decisions` with the reviewer code and rubric version.

Research conclusions use reviewed findings, or report that the findings are automated and provisional.

## 6. Calibration plan (before main collection)

1. Two reviewers independently score a reference sample (at least 30 explanations across families) with the anchors above.
2. Compare their scores, adjudicate disagreements, and revise definitions. Report agreement (for example, Cohen’s κ per dimension).
3. Measure comparator–reviewer agreement on held-out families, and freeze the comparator prompt version.
4. Do not present a model’s self-reported confidence as calibrated certainty.
