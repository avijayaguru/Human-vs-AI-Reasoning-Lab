-- Integrity rules enforced by the database itself, not only by server code.

-- ---------------------------------------------------------------- state machine
-- DRAFT -> SUBMITTED -> EVALUATING -> READY | EVALUATION_FAILED
-- EVALUATION_FAILED -> EVALUATING (retry). Nothing ever returns to DRAFT, so a
-- failure can never unlock a first response.
create or replace function private.guard_attempt_update() returns trigger
language plpgsql as $$
begin
  if new.participant_id <> old.participant_id
     or new.problem_version_id <> old.problem_version_id
     or new.family_id <> old.family_id
     or new.study_version <> old.study_version
     or new.study_mode <> old.study_mode
     or new.study_arm <> old.study_arm
     or new.exposure <> old.exposure
     or new.started_at <> old.started_at then
    raise exception 'attempt assignment fields are immutable' using errcode = 'RL422';
  end if;
  if old.selected_baseline_id is not null and new.selected_baseline_id is distinct from old.selected_baseline_id then
    raise exception 'selected baseline is frozen once bound' using errcode = 'RL422';
  end if;
  if old.submitted_at is not null and new.submitted_at is distinct from old.submitted_at then
    raise exception 'submission time is immutable' using errcode = 'RL422';
  end if;
  if new.state <> old.state and not (
       (old.state = 'DRAFT' and new.state = 'SUBMITTED')
    or (old.state = 'SUBMITTED' and new.state in ('EVALUATING', 'EVALUATION_FAILED'))
    or (old.state = 'EVALUATING' and new.state in ('READY', 'EVALUATION_FAILED'))
    or (old.state = 'EVALUATION_FAILED' and new.state = 'EVALUATING')
  ) then
    raise exception 'illegal attempt transition % -> %', old.state, new.state using errcode = 'RL422';
  end if;
  return new;
end $$;

create trigger attempts_guard before update on public.attempts
  for each row execute function private.guard_attempt_update();

-- ---------------------------------------------------------------- immutable first response
-- Only the retention/deletion routine may redact text, and only by setting a
-- transaction-local flag that browser roles cannot reach (they have no UPDATE
-- privilege in the first place).
create or replace function private.guard_first_submission_update() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('app.allow_redaction', true), '') = 'on'
     and new.attempt_id = old.attempt_id
     and new.final_answer = old.final_answer
     and new.locked_at = old.locked_at
     and new.redacted_at is not null then
    return new;
  end if;
  raise exception 'first submissions are immutable' using errcode = 'RL423';
end $$;

create trigger first_submissions_immutable before update on public.first_submissions
  for each row execute function private.guard_first_submission_update();

-- Published problem versions are immutable except for retirement.
create or replace function private.guard_problem_version_update() returns trigger
language plpgsql as $$
begin
  if old.status = 'published' and (
       new.public_payload <> old.public_payload
    or new.content_hash <> old.content_hash
    or new.category <> old.category
    or new.family_id <> old.family_id
    or new.version <> old.version
    or new.variant <> old.variant
  ) then
    raise exception 'published problem versions are immutable; publish a new version' using errcode = 'RL423';
  end if;
  return new;
end $$;

create trigger problem_versions_immutable before update on public.problem_versions
  for each row execute function private.guard_problem_version_update();

create or replace function private.guard_private_key_update() returns trigger
language plpgsql as $$
begin
  if exists (select 1 from public.problem_versions p where p.id = old.problem_version_id and p.status = 'published')
     and (new.validator <> old.validator or new.rubric <> old.rubric) then
    raise exception 'keys of published versions are immutable; publish a new version' using errcode = 'RL423';
  end if;
  return new;
end $$;

create trigger private_keys_immutable before update on private.private_problem_keys
  for each row execute function private.guard_private_key_update();

-- ---------------------------------------------------------------- atomic submission
-- Called by the server *as the participant* (role authenticated + JWT claims), so
-- ownership is checked by the database using auth.uid(). In one transaction:
-- verify owner and DRAFT state, create exactly one first_submission, lock the
-- attempt, bind the server-selected baseline, and enqueue exactly one job.
-- Replays with the same idempotency key return the original rows.
create or replace function public.submit_first_response(
  p_attempt_id uuid,
  p_final_answer jsonb,
  p_main_approach text,
  p_alternatives text,
  p_assumptions text,
  p_confidence integer,
  p_idempotency_key text
) returns table (submission_id uuid, job_id uuid, replayed boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_attempt public.attempts%rowtype;
  v_existing public.first_submissions%rowtype;
  v_baseline uuid;
  v_submission uuid;
  v_job uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = 'RL401';
  end if;

  select * into v_attempt from public.attempts
   where id = p_attempt_id and participant_id = v_uid
   for update;                                   -- serialises concurrent submits
  if not found then
    raise exception 'attempt not found' using errcode = 'RL404';
  end if;

  if v_attempt.state <> 'DRAFT' then
    select * into v_existing from public.first_submissions where attempt_id = v_attempt.id;
    if found and v_existing.idempotency_key = p_idempotency_key then
      select j.id into v_job from private.evaluation_jobs j where j.attempt_id = v_attempt.id;
      return query select v_existing.id, v_job, true;
      return;
    end if;
    raise exception 'attempt already locked' using errcode = 'RL409';
  end if;

  select s.baseline_id into v_baseline
    from private.study_baseline_selection s
   where s.study_version = v_attempt.study_version
     and s.problem_version_id = v_attempt.problem_version_id
     and s.arm in (v_attempt.study_arm, 'default')
   order by (s.arm = v_attempt.study_arm) desc
   limit 1;
  if v_baseline is null then
    raise exception 'no frozen AI baseline for this problem version' using errcode = 'RL503';
  end if;

  insert into public.first_submissions
    (attempt_id, participant_id, final_answer, main_approach, alternatives, assumptions, confidence, idempotency_key)
  values
    (v_attempt.id, v_uid, p_final_answer, p_main_approach,
     nullif(btrim(p_alternatives), ''), nullif(btrim(p_assumptions), ''), p_confidence, p_idempotency_key)
  returning id into v_submission;

  update public.attempts
     set state = 'SUBMITTED', submitted_at = now(), selected_baseline_id = v_baseline
   where id = v_attempt.id;

  insert into private.evaluation_jobs (attempt_id, idempotency_key)
  values (v_attempt.id, 'job:' || v_attempt.id::text)
  returning id into v_job;

  return query select v_submission, v_job, false;
end $$;

revoke all on function public.submit_first_response(uuid, jsonb, text, text, text, integer, text) from public, anon;
grant execute on function public.submit_first_response(uuid, jsonb, text, text, text, integer, text) to authenticated;

-- Internal helpers are never callable by browser roles.
revoke all on function private.guard_attempt_update() from public, anon, authenticated;
revoke all on function private.guard_first_submission_update() from public, anon, authenticated;
revoke all on function private.guard_problem_version_update() from public, anon, authenticated;
revoke all on function private.guard_private_key_update() from public, anon, authenticated;

-- ---------------------------------------------------------------- job queue
-- Atomic claim with a lease. SKIP LOCKED lets several workers run safely;
-- an expired lease makes a crashed job claimable again; attempt_count bounds retries.
create or replace function private.claim_evaluation_job(
  p_worker text, p_lease_seconds integer, p_attempt_id uuid default null
) returns setof private.evaluation_jobs
language sql as $$
  update private.evaluation_jobs j
     set status = 'running',
         lease_owner = p_worker,
         lease_until = now() + make_interval(secs => p_lease_seconds),
         attempt_count = j.attempt_count + 1,
         updated_at = now()
   where j.id = (
     select c.id from private.evaluation_jobs c
      where c.attempt_count < c.max_attempts
        and (p_attempt_id is null or c.attempt_id = p_attempt_id)
        and (
              (c.status in ('queued', 'retry_scheduled') and c.next_run_at <= now())
           or (c.status = 'running' and c.lease_until < now())
        )
      order by c.next_run_at
      for update skip locked
      limit 1
   )
  returning j.*;
$$;
revoke all on function private.claim_evaluation_job(text, integer, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- research eligibility
-- One place that decides what research may use. Exports, unpublished aggregates
-- and analysis read only from this view.
create or replace view private.research_eligible_attempts as
select a.*
  from public.attempts a
  join public.participants p on p.id = a.participant_id
  join private.ai_baselines b on b.id = a.selected_baseline_id
 where a.study_mode = 'study'
   and a.state = 'READY'
   and b.source = 'model'
   and p.research_withdrawn_at is null
   and (
     select c.granted from public.consent_events c
      where c.participant_id = a.participant_id and c.purpose = 'research_reuse'
      order by c.created_at desc, c.id desc limit 1
   ) is true;
revoke all on private.research_eligible_attempts from public, anon, authenticated;
