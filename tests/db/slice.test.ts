/**
 * End-to-end service tests against a real Postgres with the production migrations.
 * Covers acceptance tests 1–4, 6, 8 and 10 at the service/database layer.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asBrowser, configureTestEnv, dbAvailable, newParticipant, raw, resetDatabase, sampleSubmission } from "./helpers";

configureTestEnv();

const available = await dbAvailable();
if (!available) console.warn("\n[tests/db] Local Postgres not reachable — run `npm run db:local:start`. Skipping DB tests.\n");

const svc = await import("@/lib/attempts/service");
const runner = await import("@/lib/evaluation/runner");
const { ScriptedProvider } = await import("@/lib/ai/provider");
const { getPool } = await import("@/lib/db/pool");

const ROOM = { fields: { mon: "chess", tue: "poetry", wed: "robotics" } };

describe.skipIf(!available)("vertical slice against Postgres", () => {
  let alice: string;
  let bob: string;
  let attemptId: string;

  beforeAll(async () => {
    await resetDatabase();
    alice = await newParticipant();
    bob = await newParticipant();
  });
  afterAll(async () => {
    await getPool().end();
    globalThis.__rlPool = undefined;
  });

  it("assigns an attempt in DRAFT with server-chosen version, arm and exposure", async () => {
    const a = await svc.createAttempt(alice, "study-room-week");
    attemptId = a.id;
    const [row] = await raw("select state, study_arm, exposure, study_mode, selected_baseline_id from public.attempts where id = $1", [a.id]);
    expect(row).toMatchObject({ state: "DRAFT", study_arm: "standard", exposure: "first_exposure", study_mode: "demo", selected_baseline_id: null });
    // Starting the same family again resumes the draft rather than duplicating it.
    expect((await svc.createAttempt(alice, "study-room-week")).id).toBe(a.id);
  });

  describe("AT1: nothing protected is reachable before the lock", () => {
    it("result endpoint refuses with 409 and no payload", async () => {
      await expect(svc.getResult(alice, attemptId)).rejects.toMatchObject({ status: 409, code: "not_locked" });
    });
    it("browser roles cannot read keys, baselines, jobs or study selection", async () => {
      for (const table of ["private.private_problem_keys", "private.ai_baselines", "private.evaluation_jobs", "private.study_baseline_selection", "private.review_decisions"]) {
        await expect(asBrowser(alice, `select * from ${table} limit 1`)).rejects.toThrow(/permission denied/);
        await expect(asBrowser(null, `select * from ${table} limit 1`)).rejects.toThrow(/permission denied/);
      }
    });
    it("public problem rows expose only public columns", async () => {
      await expect(asBrowser(null, "select content_hash from public.problem_versions limit 1")).rejects.toThrow(/permission denied/);
      const rows = await asBrowser(null, "select public_payload from public.problem_versions");
      expect(rows.length).toBe(16);
      expect(JSON.stringify(rows)).not.toMatch(/expected_solutions|reviewed_explanation|"accepted"/);
    });
    it("no evaluation row exists or is readable before submission", async () => {
      expect(await asBrowser(alice, "select * from public.evaluations")).toHaveLength(0);
    });
  });

  describe("AT3: duplicate simultaneous submissions", () => {
    it("create exactly one immutable submission and one job", async () => {
      const key = "same-key-123456";
      const results = await Promise.allSettled([
        ...Array.from({ length: 6 }, () => svc.submitFirstResponse(alice, attemptId, sampleSubmission(ROOM, key))),
        ...Array.from({ length: 3 }, (_, i) => svc.submitFirstResponse(alice, attemptId, sampleSubmission(ROOM, `other-key-${i}-abcdef`))),
      ]);
      const ok = results.filter((r) => r.status === "fulfilled").map((r) => (r as PromiseFulfilledResult<any>).value);
      const rejected = results.filter((r) => r.status === "rejected").map((r) => (r as PromiseRejectedResult).reason);
      expect(ok).toHaveLength(6);
      expect(new Set(ok.map((r) => r.submission_id)).size).toBe(1);
      expect(ok.filter((r) => !r.replayed)).toHaveLength(1);
      expect(rejected).toHaveLength(3);
      for (const r of rejected) expect(r).toMatchObject({ status: 409 });
      expect(await raw("select id from public.first_submissions where attempt_id = $1", [attemptId])).toHaveLength(1);
      expect(await raw("select id from private.evaluation_jobs where attempt_id = $1", [attemptId])).toHaveLength(1);
      const [a] = await raw("select state, selected_baseline_id from public.attempts where id = $1", [attemptId]);
      expect(a.state).toBe("SUBMITTED");
      expect(a.selected_baseline_id).toBeTruthy();
    });
  });

  describe("AT4: locked text cannot be edited", () => {
    it("browser role has no UPDATE/DELETE/INSERT privilege", async () => {
      await expect(asBrowser(alice, "update public.first_submissions set main_approach = 'changed' where attempt_id = $1", [attemptId])).rejects.toThrow(/permission denied/);
      await expect(asBrowser(alice, "delete from public.first_submissions where attempt_id = $1", [attemptId])).rejects.toThrow(/permission denied/);
      await expect(asBrowser(alice, "update public.attempts set state = 'DRAFT' where id = $1", [attemptId])).rejects.toThrow(/permission denied/);
    });
    it("even privileged server code is stopped by triggers", async () => {
      await expect(raw("update public.first_submissions set main_approach = 'changed' where attempt_id = $1", [attemptId])).rejects.toThrow(/immutable/);
      await expect(raw("update public.attempts set state = 'DRAFT' where id = $1", [attemptId])).rejects.toThrow(/illegal attempt transition/);
    });
    it("submitting again with a new key is refused", async () => {
      await expect(svc.submitFirstResponse(alice, attemptId, sampleSubmission({ fields: { mon: "poetry", tue: "chess", wed: "robotics" } }))).rejects.toMatchObject({ status: 409 });
    });
  });

  describe("AT2: another user cannot read, submit, reveal, revise or delete", () => {
    it("is invisible to Bob through RLS and every service", async () => {
      expect(await asBrowser(bob, "select * from public.attempts where id = $1", [attemptId])).toHaveLength(0);
      expect(await asBrowser(bob, "select * from public.first_submissions where attempt_id = $1", [attemptId])).toHaveLength(0);
      await expect(svc.getResult(bob, attemptId)).rejects.toMatchObject({ status: 404 });
      await expect(svc.getWorkspace(bob, attemptId)).rejects.toMatchObject({ status: 404 });
      await expect(svc.submitFirstResponse(bob, attemptId, sampleSubmission(ROOM))).rejects.toMatchObject({ status: 404 });
      await expect(svc.addFeedback(bob, attemptId, { kind: "dispute", finding_id: null, comment: null })).rejects.toMatchObject({ status: 404 });
      await expect(svc.addRevision(bob, attemptId, { revised_answer: ROOM, note: null })).rejects.toMatchObject({ status: 404 });
      // Bob calling the lock function directly for Alice's attempt
      await expect(asBrowser(bob, "select * from public.submit_first_response($1, $2, 'x x x', null, null, null, 'bob-key-12345')", [attemptId, ROOM])).rejects.toThrow(/attempt not found/);
      const { deleteAllData } = await import("@/lib/privacy/service");
      await deleteAllData(bob);
      expect(await raw("select id from public.attempts where id = $1", [attemptId])).toHaveLength(1);
      bob = await newParticipant();
    });
  });

  describe("evaluation and reveal", () => {
    it("runs validator + rule-based comparator and reveals to the owner", async () => {
      const r = await runner.processNextJob({ attemptId, comparator: { kind: "rule_based_demo" }, random: () => 0.1 });
      expect(r.status).toBe("ready");
      const view = await svc.getResult(alice, attemptId);
      expect(view.evaluation_state).toBe("ready");
      expect(view.answer_check?.human.status).toBe("correct");
      expect(view.answer_check?.ai.status).toBe("correct");
      expect(view.ai?.source).toBe("simulated_demo");
      expect(view.comparison?.kind).toBe("rule_based_demo");
      expect(view.comparison?.offsets_valid).toBe(true);
      for (const f of view.comparison!.findings) {
        if (f.evidence_excerpt) {
          const text = f.side === "human" ? view.human_doc.text : view.ai!.doc.text;
          expect(text.slice(f.character_offsets![0], f.character_offsets![1])).toBe(f.evidence_excerpt);
        }
      }
      expect(view.reviewed_explanation?.accepted_summary).toContain("Monday Chess");
      const [a] = await raw("select revealed_at from public.attempts where id = $1", [attemptId]);
      expect(a.revealed_at).toBeTruthy();
    });
  });

  describe("AT8: provider failure preserves the response and recovers within bounds", () => {
    it("fails honestly, retries, then succeeds", async () => {
      const { id } = await svc.createAttempt(alice, "relay-order");
      await svc.submitFirstResponse(alice, id, { ...sampleSubmission({ fields: { leg1: "dee", leg2: "ana", leg3: "cy", leg4: "ben" } }) });
      const before = await raw("select * from public.first_submissions where attempt_id = $1", [id]);

      const timeout = new ScriptedProvider([() => ({ kind: "timeout" })]);
      const r1 = await runner.processNextJob({ attemptId: id, comparator: { kind: "model", provider: timeout, model: "test-model", timeoutMs: 1000, maxOutputTokens: 1000 } });
      expect(r1).toMatchObject({ status: "failed", code: "timeout", terminal: false });
      let view = await svc.getResult(alice, id);
      expect(view.evaluation_state).toBe("failed_retrying");
      expect(view.answer_check?.human.status).toBe("correct"); // validator result still shown
      expect(view.comparison).toBeNull(); // no fake comparison
      expect(await raw("select * from public.first_submissions where attempt_id = $1", [id])).toEqual(before);

      // Not due yet (backoff) — the worker leaves it alone.
      expect((await runner.processNextJob({ attemptId: id, comparator: { kind: "rule_based_demo" } })).status).toBe("none");
      await raw("update private.evaluation_jobs set next_run_at = now() where attempt_id = $1", [id]);
      const r2 = await runner.processNextJob({ attemptId: id, comparator: { kind: "rule_based_demo" } });
      expect(r2.status).toBe("ready");
      view = await svc.getResult(alice, id);
      expect(view.evaluation_state).toBe("ready");
      expect(await raw("select * from public.first_submissions where attempt_id = $1", [id])).toEqual(before);
    });

    it("stops after max attempts (dead), then allows a bounded manual retry", async () => {
      const { id } = await svc.createAttempt(alice, "garden-plots");
      await svc.submitFirstResponse(alice, id, sampleSubmission({ fields: { p1: "tomatoes", p2: "herbs", p3: "empty", p4: "beans", p5: "squash" } }));
      const failing = () => ({ kind: "model" as const, provider: new ScriptedProvider([() => ({ kind: "rate_limited" })]), model: "m", timeoutMs: 1000, maxOutputTokens: 500 });
      for (let i = 0; i < 3; i++) {
        await raw("update private.evaluation_jobs set next_run_at = now() where attempt_id = $1", [id]);
        await runner.processNextJob({ attemptId: id, comparator: failing() });
      }
      const [job] = await raw("select status, attempt_count from private.evaluation_jobs where attempt_id = $1", [id]);
      expect(job).toMatchObject({ status: "dead", attempt_count: 3 });
      expect((await svc.getResult(alice, id)).evaluation_state).toBe("failed_needs_retry");
      await raw("update private.evaluation_jobs set next_run_at = now() where attempt_id = $1", [id]);
      expect((await runner.processNextJob({ attemptId: id, comparator: { kind: "rule_based_demo" } })).status).toBe("none");
      expect(await runner.requeueForRetry(id)).toBe(true);
      expect((await runner.processNextJob({ attemptId: id, comparator: { kind: "rule_based_demo" } })).status).toBe("ready");
    });

    it("an expired lease is reclaimed and the stale worker cannot overwrite", async () => {
      const { id } = await svc.createAttempt(alice, "errand-route");
      await svc.submitFirstResponse(alice, id, sampleSubmission({ fields: { s1: "library", s2: "pharmacy", s3: "bakery", s4: "senior", s5: "foodbank" } }));
      const [claimed] = await raw("select * from private.claim_evaluation_job('crashed-worker', 60, $1)", [id]);
      expect(claimed.lease_owner).toBe("crashed-worker");
      expect((await runner.processNextJob({ attemptId: id, comparator: { kind: "rule_based_demo" } })).status).toBe("none");
      await raw("update private.evaluation_jobs set lease_until = now() - interval '1 second' where attempt_id = $1", [id]);
      expect((await runner.processNextJob({ attemptId: id, comparator: { kind: "rule_based_demo" } })).status).toBe("ready");
      const stale = await raw("update private.evaluation_jobs set status = 'dead' where attempt_id = $1 and lease_owner = 'crashed-worker' returning id", [id]);
      expect(stale).toHaveLength(0);
    });
  });

  describe("AT10: revisions never overwrite; repeats are flagged", () => {
    it("stores a revision separately and flags re-exposure", async () => {
      const before = await raw("select final_answer, main_approach from public.first_submissions where attempt_id = $1", [attemptId]);
      const rev = await svc.addRevision(alice, attemptId, { revised_answer: { fields: { mon: "poetry", tue: "chess", wed: "robotics" } }, note: "Trying something" });
      expect(rev.validation.status).toBe("incorrect");
      expect(await raw("select final_answer, main_approach from public.first_submissions where attempt_id = $1", [attemptId])).toEqual(before);
      const view = await svc.getResult(alice, attemptId);
      expect(view.revisions).toHaveLength(1);
      expect(view.submission.final_answer).toEqual(ROOM);

      const again = await svc.createAttempt(alice, "study-room-week");
      expect(again.id).not.toBe(attemptId);
      const [row] = await raw("select exposure from public.attempts where id = $1", [again.id]);
      expect(row.exposure).toBe("previously_revealed");
    });
  });

  describe("feedback", () => {
    it("records a dispute and marks the evaluation disputed", async () => {
      const view = await svc.getResult(alice, attemptId);
      const finding = view.comparison!.findings[0];
      await svc.addFeedback(alice, attemptId, { kind: "dispute", finding_id: finding.id, comment: "That quote is about a different rule." });
      expect((await svc.getResult(alice, attemptId)).review_state).toBe("disputed");
      await expect(svc.addFeedback(alice, attemptId, { kind: "dispute", finding_id: "f-does-not-exist", comment: null })).rejects.toMatchObject({ status: 400 });
    });
  });

  describe("input limits", () => {
    it("rejects incomplete answers before locking", async () => {
      const { id } = await svc.createAttempt(alice, "average-empty-list");
      await expect(svc.submitFirstResponse(alice, id, sampleSubmission({ fields: { line: "l6" } }))).rejects.toMatchObject({ code: "incomplete_answer" });
      const [a] = await raw("select state from public.attempts where id = $1", [id]);
      expect(a.state).toBe("DRAFT");
    });
    it("database constraints cap text length even if the API were bypassed", async () => {
      const { id } = await svc.createAttempt(alice, "volunteer-hours");
      await expect(
        asBrowser(alice, "select * from public.submit_first_response($1, $2, $3, null, null, null, 'direct-key-123')", [id, { fields: { line: "l3", fix: "a" } }, "x".repeat(5000)]),
      ).rejects.toThrow(/check constraint/);
    });
  });
});
