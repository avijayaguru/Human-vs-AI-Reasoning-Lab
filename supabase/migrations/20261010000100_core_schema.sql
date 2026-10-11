-- Reasoning Lab core schema.
-- Design notes (see docs/architecture.md):
--   * public schema  = tables a signed-in participant may read (own rows only, via RLS)
--   * private schema = server-only tables (answer keys, AI baselines, jobs, study config).
--     Supabase's Data API exposes only `public` by default, and browser roles get no
--     USAGE on `private`, so these tables are unreachable from the browser even if a
--     policy were misconfigured.

create extension if not exists pgcrypto;

create schema if not exists private;

-- ---------------------------------------------------------------- enums
create type public.attempt_state as enum ('DRAFT', 'SUBMITTED', 'EVALUATING', 'READY', 'EVALUATION_FAILED');
create type public.problem_category as enum ('logic', 'debugging', 'community', 'math', 'chess', 'ethics');
create type public.consent_purpose as enum ('ai_processing', 'research_reuse');
create type public.exposure_kind as enum ('first_exposure', 'repeat_family', 'previously_revealed');
create type public.review_state as enum ('automated_provisional', 'human_confirmed', 'human_corrected', 'disputed');
create type private.job_status as enum ('queued', 'running', 'succeeded', 'retry_scheduled', 'dead');
create type private.baseline_source as enum ('model', 'simulated_demo');

-- ---------------------------------------------------------------- participants
-- Pseudonymous: the id is the authenticated (often anonymous) Supabase user id.
-- No names, schools, birth dates, or contact details are stored anywhere.
create table public.participants (
  id uuid primary key references auth.users (id) on delete cascade,
  pseudonym text not null unique,
  experience_band text check (experience_band in ('new', 'some', 'experienced', 'prefer_not_to_say')),
  research_withdrawn_at timestamptz,
  created_at timestamptz not null default now()
);

-- Append-only consent log. Current state = latest event per purpose.
create table public.consent_events (
  id bigint generated always as identity primary key,
  participant_id uuid not null references public.participants (id) on delete cascade,
  purpose public.consent_purpose not null,
  granted boolean not null,
  notice_version text not null check (length(notice_version) between 1 and 40),
  created_at timestamptz not null default now()
);
create index consent_events_participant_idx on public.consent_events (participant_id, purpose, created_at desc);

-- ---------------------------------------------------------------- problems
create table public.problem_versions (
  id text primary key,                       -- e.g. community.venue@1-with-access
  family_id text not null,                   -- e.g. community.venue
  slug text not null,                        -- URL slug for the family
  version integer not null check (version > 0),
  variant text not null default 'standard',  -- matched variants share a family
  category public.problem_category not null,
  difficulty text not null check (difficulty in ('easy', 'moderate')),
  est_minutes integer not null check (est_minutes between 1 and 60),
  title text not null,
  public_payload jsonb not null,             -- statement, facts, constraints, answer format
  provenance jsonb not null,                 -- author, license, created, contamination note
  status text not null default 'draft' check (status in ('draft', 'published', 'retired')),
  review_status text not null default 'author_checked'
    check (review_status in ('author_checked', 'independently_reviewed')),
  content_hash text not null,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  unique (family_id, version, variant)
);
create index problem_versions_family_idx on public.problem_versions (family_id, status);

-- Answer keys, validator configs, rubrics, reviewed explanations. Server only.
create table private.private_problem_keys (
  problem_version_id text primary key references public.problem_versions (id) on delete cascade,
  validator jsonb not null,
  rubric jsonb not null,
  reviewed_explanation jsonb not null,
  review jsonb not null,
  validator_version text not null,
  rubric_version text not null,
  created_at timestamptz not null default now()
);

-- Independent AI solver outputs, precomputed per problem version + model configuration.
create table private.ai_baselines (
  id uuid primary key default gen_random_uuid(),
  problem_version_id text not null references public.problem_versions (id) on delete restrict,
  source private.baseline_source not null,
  provider text not null,
  model_id text not null,
  model_snapshot text,
  generation_settings jsonb not null default '{}'::jsonb,
  prompt_version text not null,
  prompt_hash text not null,
  schema_version text not null,
  config_hash text not null,
  output jsonb not null,
  usage jsonb,
  created_at timestamptz not null default now(),
  unique (problem_version_id, config_hash)
);

-- Which baseline a study version uses for each problem version (frozen before collection).
create table private.study_baseline_selection (
  study_version text not null,
  problem_version_id text not null references public.problem_versions (id) on delete restrict,
  arm text not null default 'default',
  baseline_id uuid not null references private.ai_baselines (id) on delete restrict,
  frozen_at timestamptz not null default now(),
  primary key (study_version, problem_version_id, arm)
);

-- ---------------------------------------------------------------- attempts
create table public.attempts (
  id uuid primary key default gen_random_uuid(),
  participant_id uuid not null references public.participants (id) on delete cascade,
  problem_version_id text not null references public.problem_versions (id) on delete restrict,
  family_id text not null,
  study_version text not null,
  study_mode text not null check (study_mode in ('demo', 'study')),
  study_arm text not null,
  exposure public.exposure_kind not null,
  state public.attempt_state not null default 'DRAFT',
  selected_baseline_id uuid references private.ai_baselines (id) on delete restrict,
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  revealed_at timestamptz,
  constraint locked_has_timestamp check (state = 'DRAFT' or submitted_at is not null),
  constraint locked_has_baseline check (state = 'DRAFT' or selected_baseline_id is not null)
);
create index attempts_participant_idx on public.attempts (participant_id, started_at desc);
create index attempts_family_idx on public.attempts (participant_id, family_id);

-- Exactly one immutable first response per attempt.
create table public.first_submissions (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null unique references public.attempts (id) on delete cascade,
  participant_id uuid not null references public.participants (id) on delete cascade,
  final_answer jsonb not null check (jsonb_typeof(final_answer) = 'object' and pg_column_size(final_answer) < 8192),
  main_approach text not null check (length(main_approach) between 1 and 4000),
  alternatives text check (alternatives is null or length(alternatives) <= 3000),
  assumptions text check (assumptions is null or length(assumptions) <= 3000),
  confidence integer check (confidence is null or confidence between 0 and 100),
  idempotency_key text not null check (length(idempotency_key) between 8 and 100),
  locked_at timestamptz not null default now(),
  redacted_at timestamptz
);

-- ---------------------------------------------------------------- evaluation
create table private.evaluation_jobs (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null unique references public.attempts (id) on delete cascade,
  idempotency_key text not null unique,
  status private.job_status not null default 'queued',
  attempt_count integer not null default 0,
  max_attempts integer not null default 3 check (max_attempts between 1 and 10),
  lease_owner text,
  lease_until timestamptz,
  next_run_at timestamptz not null default now(),
  last_error_code text check (last_error_code is null or length(last_error_code) <= 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index evaluation_jobs_due_idx on private.evaluation_jobs (status, next_run_at);

create table public.evaluations (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null unique references public.attempts (id) on delete cascade,
  participant_id uuid not null references public.participants (id) on delete cascade,
  baseline_id uuid not null references private.ai_baselines (id) on delete restrict,
  human_validation jsonb not null,
  ai_validation jsonb not null,
  comparison jsonb,
  comparison_status text not null default 'pending' check (comparison_status in ('pending', 'complete', 'failed')),
  comparator_kind text check (comparator_kind in ('rule_based_demo', 'model')),
  comparator_model_id text,
  comparator_prompt_version text,
  comparator_prompt_hash text,
  schema_version text not null,
  rubric_version text not null,
  validator_version text not null,
  study_version text not null,
  ab_mapping jsonb,
  token_usage jsonb,
  rejected_findings_count integer not null default 0,
  review_state public.review_state not null default 'automated_provisional',
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

-- Post-reveal answers live here; they never overwrite first_submissions.
create table public.revisions (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.attempts (id) on delete cascade,
  participant_id uuid not null references public.participants (id) on delete cascade,
  revised_answer jsonb not null check (jsonb_typeof(revised_answer) = 'object' and pg_column_size(revised_answer) < 8192),
  note text check (note is null or length(note) <= 2000),
  assistance_shown text not null check (assistance_shown in ('full_comparison', 'answer_check_only')),
  revision_validation jsonb,
  ai_shown_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index revisions_attempt_idx on public.revisions (attempt_id, created_at);

create table public.feedback (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.attempts (id) on delete cascade,
  participant_id uuid not null references public.participants (id) on delete cascade,
  finding_id text check (finding_id is null or length(finding_id) <= 80),
  kind text not null check (kind in ('dispute', 'unclear', 'helpful')),
  comment text check (comment is null or length(comment) <= 1000),
  status text not null default 'open' check (status in ('open', 'resolved')),
  created_at timestamptz not null default now()
);

create table private.review_decisions (
  id uuid primary key default gen_random_uuid(),
  evaluation_id uuid not null references public.evaluations (id) on delete cascade,
  reviewer text not null,                        -- pseudonymous reviewer code
  rubric_version text not null,
  decision text not null check (decision in ('confirm', 'correct', 'reject')),
  corrected_findings jsonb,
  notes text,
  created_at timestamptz not null default now()
);

-- Reviewed aggregate releases. Only 'approved' rows are ever public.
create table public.published_aggregates (
  id uuid primary key default gen_random_uuid(),
  study_version text not null,
  status text not null default 'draft' check (status in ('draft', 'approved', 'stale')),
  min_cell integer not null check (min_cell >= 5),
  eligible_participants integer not null,
  eligible_attempts integer not null,
  payload jsonb not null,
  computed_at timestamptz not null default now(),
  approved_at timestamptz,
  approved_by text
);
