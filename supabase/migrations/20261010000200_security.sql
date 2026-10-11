-- Row-level security and privileges.
--
-- Principle: browser roles (anon, authenticated) can only READ their own rows in
-- a few public tables. Every write goes through the Next.js server, which either
-- (a) calls a SECURITY DEFINER function under the user's identity, where the
-- function itself re-checks ownership with auth.uid(), or (b) uses the privileged
-- server connection after re-checking ownership in code.
--
-- Supabase grants ALL on new public tables to anon/authenticated by default, so we
-- revoke explicitly and then grant the minimum.

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on schema private from public, anon, authenticated;
revoke all on all tables in schema private from public, anon, authenticated;

alter default privileges in schema private revoke all on tables from public;
alter default privileges in schema private revoke execute on functions from public;

-- RLS on every table, including server-only ones (defence in depth).
alter table public.participants enable row level security;
alter table public.consent_events enable row level security;
alter table public.problem_versions enable row level security;
alter table public.attempts enable row level security;
alter table public.first_submissions enable row level security;
alter table public.evaluations enable row level security;
alter table public.revisions enable row level security;
alter table public.feedback enable row level security;
alter table public.published_aggregates enable row level security;
alter table private.private_problem_keys enable row level security;
alter table private.ai_baselines enable row level security;
alter table private.study_baseline_selection enable row level security;
alter table private.evaluation_jobs enable row level security;
alter table private.review_decisions enable row level security;

-- ---------------------------------------------------------------- public catalog
-- Published problem statements are public. Column-level grant keeps internal
-- columns (content_hash etc.) out of the API surface.
grant select (id, family_id, slug, version, variant, category, difficulty, est_minutes,
              title, public_payload, provenance, status, published_at)
  on public.problem_versions to anon, authenticated;
create policy problem_versions_public_read on public.problem_versions
  for select to anon, authenticated
  using (status = 'published');

grant select on public.published_aggregates to anon, authenticated;
create policy published_aggregates_approved_only on public.published_aggregates
  for select to anon, authenticated
  using (status = 'approved');

-- ---------------------------------------------------------------- own rows only
grant select (id, pseudonym, experience_band, research_withdrawn_at, created_at)
  on public.participants to authenticated;
create policy participants_self on public.participants
  for select to authenticated using (id = (select auth.uid()));

grant select on public.consent_events to authenticated;
create policy consent_events_self on public.consent_events
  for select to authenticated using (participant_id = (select auth.uid()));

grant select on public.attempts to authenticated;
create policy attempts_self on public.attempts
  for select to authenticated using (participant_id = (select auth.uid()));

-- Locked text is readable by its owner but never updatable or deletable by them:
-- there is no INSERT/UPDATE/DELETE grant at all for browser roles.
grant select on public.first_submissions to authenticated;
create policy first_submissions_self on public.first_submissions
  for select to authenticated using (participant_id = (select auth.uid()));

-- Evaluations exist only after the lock, but we also require a locked attempt so
-- a future code path that inserts early can never leak a baseline.
grant select on public.evaluations to authenticated;
create policy evaluations_self_after_lock on public.evaluations
  for select to authenticated using (
    participant_id = (select auth.uid())
    and exists (
      select 1 from public.attempts a
      where a.id = evaluations.attempt_id
        and a.participant_id = (select auth.uid())
        and a.state <> 'DRAFT'
    )
  );

grant select on public.revisions to authenticated;
create policy revisions_self on public.revisions
  for select to authenticated using (participant_id = (select auth.uid()));

grant select on public.feedback to authenticated;
create policy feedback_self on public.feedback
  for select to authenticated using (participant_id = (select auth.uid()));

-- Private tables: no grants, no policies => no browser access.
