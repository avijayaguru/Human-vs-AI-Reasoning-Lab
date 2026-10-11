# Study protocol — draft v0.1 (exploratory pilot)

**Status:** draft for mentor review. The pilot is exploratory. Nothing in this document
claims ethics approval or legal compliance. Freeze this file, together with `STUDY_VERSION`,
before collecting any study data.

## 1. Question

For the tasks in this repository, the participating adult volunteers, and **one specified
model configuration** (recorded as `AI_SOLVER_MODEL` with its snapshot, prompt version and
settings), when does a participant’s first response meet every task requirement while the
AI response does not, and when does the reverse happen?

## 2. Hypotheses (direction not assumed)

- **H1.** The paired outcome pattern differs between matched community-task variants that
  include a practical constraint (step-free access, nut allergy, first-aid certification,
  no home internet) and those that omit it.
- **H2.** The number of distinct alternatives stated in an explanation is not, by itself,
  associated with a correct or feasible answer.
- **H3.** Seeing the AI explanation is followed both by corrections (incorrect → correct)
  and by harmful switches (correct → incorrect) in optional revisions. This is descriptive
  only, because there is no control arm in v1.

Finding no reliable difference is a valid result.

## 3. Primary and secondary metrics

- **Primary:** first-response accuracy per objective domain (logic, debugging, community
  feasibility), shown as four paired outcomes: both correct, only the person correct, only
  the AI correct, neither correct. Absolute counts are always shown, and participants are
  counted separately from attempts.
- **Secondary:**
  - explicit constraint coverage (stated / total requirements);
  - distinct stated alternatives;
  - completion and dropout per family;
  - confidence versus correctness;
  - corrections and harmful switches among revisions;
  - time to submit (this includes reading and typing, so it is not comparable with model latency).
- There is no combined “winner” score and no intelligence score.

## 4. Assignment

- Participants choose tasks from the library (self-selection, documented as a limitation).
- For community families, the server assigns the with-constraint or without-constraint
  variant uniformly at random and records it as `study_arm`.
- Each problem version uses one frozen AI baseline (`study:freeze`). Every participant is
  compared with the same baseline, so the study does **not** measure AI run-to-run variance.
  Repeated AI runs are a later milestone.
- A participant’s second attempt at a family is flagged `repeat_family` or
  `previously_revealed`. It still counts as practice, but it is excluded from
  first-exposure analysis.

## 5. Sample planning

- **Pilot:** 10–20 adult volunteers. The goal is to find unclear wording, evaluator
  failures and usability problems. These are design targets, not a power calculation.
- **Main collection:** size it from pilot variability and the smallest effect of interest,
  with a mentor. The workload estimate in `deployment.md` (300 people × 5 tasks) is a
  capacity planning figure, not a sample-size justification.

## 6. Eligibility and exclusions (decided before collection)

An attempt is included in research analysis only if **all** of these hold. They are
enforced by the database view `private.research_eligible_attempts` plus the
first-exposure filter:

- `APP_MODE=study` and `STUDY_VERSION` match, and the baseline `source = 'model'`;
- the participant’s latest research-reuse consent is granted and they have not withdrawn;
- the attempt is `READY` (evaluated) and is the participant’s first exposure to that family;
- validator results are not `unverified` (these are reported as a separate count, not dropped silently).

Practice and demo attempts are never included. No attempt is removed because of its outcome.

## 7. Allowed tools

- Participants are asked to work without search or AI tools. This cannot be enforced, and
  the analysis does not assume unaided performance.
- The model is unassisted (no tools). A tool-assisted model would be a separately named
  study condition with its own `STUDY_VERSION`.

## 8. Model settings to record (stored automatically per row)

- solver: provider, model id and returned snapshot, prompt version and hash, schema
  version, reasoning effort and temperature (if any), max output tokens, token usage;
- comparator: model id, prompt version and hash, schema version, A/B mapping;
- validator version, rubric version, study version, and review state.

## 9. Analysis plan

Run `analysis/analyze.py` on the de-identified export.

- Report counts, proportions, and participant-clustered bootstrap intervals (descriptive).
- With a mentor, choose a model that accounts for participant and task clustering (for
  example, a mixed-effects logistic model) before any inferential claim.
- Pre-specify the primary comparison (H1 paired outcomes by arm). Label any other subgroup
  analysis as exploratory.

## 10. Improving the comparator without leakage

- Develop prompt and rubric changes on pilot data only.
- Hold out whole task families **and** participants for evaluation, never individual attempts.
- Freeze each comparator version, then compare old and new versions on unseen families or
  a later cohort.
- Keep both sets of findings. Never tune on the final evaluation set.

## 11. Limitations to state with every result

- Participants are self-selected volunteers, so the results are descriptive and not population estimates.
- One frozen AI baseline per task.
- Explanations show what people wrote, not what they thought.
- Automated findings are provisional until reviewed; source blinding reduces bias but does not remove it.
- The tasks are original but structurally similar to common puzzles, so there is a training-contamination risk.
- Guest identities cannot guarantee one real person per ID.

## 12. Minors

The pilot recruits adult volunteers only. Any participation by students under 18 needs
age-appropriate consent arrangements and review of the applicable school and competition
requirements before research data is collected. Exact ages are not collected.
