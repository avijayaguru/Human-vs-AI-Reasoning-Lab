# Independent content review checklist

Every problem version must be checked by a person who did not write it **before
recruitment**. Study mode only offers versions whose seed has
`independent_review.status = "approved"`.

Automated checks (`tests/unit/seeds.test.ts`) already confirm that:
- each logic and community key equals the set of answers allowed by the rules (by enumerating every possible answer);
- each debugging key equals the set of patches that pass the reviewed test cases;
- each fact table matches the validator’s attributes;
- matched variants differ only in the practical constraint;
- no private text appears in a public payload.

Those tests check internal consistency. They **cannot** check whether the task is clear,
fair, or correct in the real world. That part is yours.

For each file in `content/problems/`:

- [ ] **Wording.** Can a careful reader understand the task without asking? Does any word allow two readings (for example “before” meaning earlier versus immediately before)?
- [ ] **Rules match the text.** Each public requirement says exactly what its validator rule checks, no more and no less.
- [ ] **Answer set.** Solve it yourself, then compare with `expected_solutions` / `accepted`. Is any reasonable answer wrongly rejected, or any unreasonable one accepted?
- [ ] **Debugging tasks.** Read each patch and test case. Are the cases enough to separate correct from incorrect fixes? Is the “faulty line” question unambiguous?
- [ ] **Reviewed explanation.** Is it correct, and is it written for a learner?
- [ ] **Rubric cue words.** Do they catch common ways of stating each requirement? Are any so broad that they create false “stated” findings?
- [ ] **Fictional data.** Are names, places and numbers clearly fictional? Is there anything that could upset or single out a group?
- [ ] **Matched variants.** Is the version without the constraint still a sensible task on its own?
- [ ] **Difficulty and time estimate.** Are they plausible?

Record the result in the seed’s `review` block (reviewer code, date, notes). Changing a
published task means publishing a **new version**. The database refuses edits to
published versions.

| Problem version | Reviewer | Date | Result | Notes |
|---|---|---|---|---|
| logic.study-room@1 | | | pending | |
| logic.relay@1 | | | pending | |
| logic.garden-plots@1 | | | pending | |
| logic.errand-route@1 | | | pending | |
| debugging.average-empty@1 | | | pending | |
| debugging.volunteer-hours@1 | | | pending | |
| debugging.schedule-copy@1 | | | pending | |
| debugging.earliest-shift@1 | | | pending | |
| community.venue@1 (both variants) | | | pending | |
| community.food-bank@1 (both variants) | | | pending | |
| community.volunteer-shifts@1 (both variants) | | | pending | |
| community.library-inclusion@1 (both variants) | | | pending | |
