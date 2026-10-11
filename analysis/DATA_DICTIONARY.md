# Research export data dictionary — `research-export@1`

Produced by `npm run export:research` (or `GET /api/admin/export`, admin only).

**Rows:** one per attempt in `private.research_eligible_attempts`. These are attempts that:
- were made in study mode, against a model baseline;
- reached the `READY` state;
- belong to a participant whose latest research consent is granted and who has not withdrawn.

Repeats are included but flagged. **Raw explanations are excluded** unless `--include-text` is passed with documented approval.

| Column | Type | Meaning |
|---|---|---|
| `export_version` | text | Schema version of this export |
| `participant_key` | hex(16) | HMAC-SHA256 of the participant id with `EXPORT_SALT`. Stable within a study and not reversible without the salt |
| `attempt_key` | hex(16) | Keyed hash of the attempt id |
| `task_family` | text | Problem family, e.g. `community.venue` |
| `task_version` | text | Exact immutable problem version, e.g. `community.venue@1-with-constraint` |
| `category` | text | `logic` / `debugging` / `community` |
| `difficulty` | text | `easy` / `moderate` |
| `study_version` | text | Frozen study configuration |
| `study_arm` | text | Server-assigned arm: matched variant (`with-constraint` / `without-constraint`) or `standard` |
| `exposure` | text | `first_exposure`, `repeat_family`, or `previously_revealed` |
| `first_exposure` | bool | Include in primary analysis only when true |
| `human_status` | text | Validator result for the participant’s first answer: `correct` / `incorrect` / `unverified` |
| `ai_status` | text | Validator result for the frozen AI baseline answer (same rules) |
| `paired_outcome` | text | `both_correct`, `human_only_correct`, `ai_only_correct`, `neither_correct`, or `unverified` |
| `human_failed_constraints` | text | `|`-separated requirement IDs the participant’s answer broke |
| `ai_failed_constraints` | text | Same, for the AI answer |
| `confidence` | int 0–100 or empty | Self-reported confidence (empty = not reported) |
| `seconds_to_submit` | int | Time from attempt start to lock. Includes reading and typing; not comparable with model latency |
| `submitted_date` | date | UTC date only (no time of day) |
| `human_alternatives_count` | int | Distinct alternatives with verified quotes (paraphrases merged) |
| `ai_alternatives_count` | int | Same, for the AI explanation |
| `human_constraints_stated` | int | Requirements with an `explicit` verified quote in the participant’s explanation |
| `ai_constraints_stated` | int | Same, for the AI explanation |
| `constraints_total` | int | Number of public requirements in this task version |
| `revision_count` | int | Post-reveal revisions (stored separately; never overwrite the first response) |
| `first_revision_status` | text or empty | Validator result of the first revision |
| `baseline_model` | text | Solver model identifier |
| `baseline_prompt_version` | text | Solver prompt version |
| `comparator_kind` | text | `model` (or `rule_based_demo`, which cannot appear in study data) |
| `comparator_model` | text | Comparator model id/snapshot returned by the provider |
| `comparator_prompt_version` | text | Comparator prompt version |
| `validator_version` | text | Task validator version + engine version |
| `rubric_version` | text | Rubric version |
| `schema_version` | text | Comparator output schema version |
| `review_state` | text | `automated_provisional`, `disputed`, `human_confirmed`, `human_corrected` |
| `rejected_findings_count` | int | Comparator findings discarded by the evidence checks |
| `human_explanation` | text | **Only with `--include-text`**: the participant’s written explanation |

Companion file `*-funnel.csv`: `family_id, started, submitted, evaluated, participants`.
These are first-exposure counts for consenting, non-withdrawn study participants, used for completion and dropout.

**Analysis notes.**
- Count participants and attempts separately.
- Attempts are clustered by participant and by task.
- All participants share one AI baseline per task.
- See `docs/protocol.md` §9–11.
