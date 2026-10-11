/**
 * Research data path: eligibility, withdrawal (AT9), exposure exclusion (AT10),
 * approved-only insights, de-identified export, retention and deletion.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asBrowser, configureTestEnv, dbAvailable, newParticipant, raw, resetDatabase, sampleSubmission } from "./helpers";

configureTestEnv({
  APP_MODE: "study",
  STUDY_VERSION: "study-test",
  AI_PROVIDER: "openai",
  OPENAI_API_KEY: "sk-test-not-a-real-key",
  AI_COMPARATOR_MODEL: "test-comparator",
  AI_SOLVER_MODEL: "test-solver",
});

const available = await dbAvailable();
const { resetEnvCache } = await import("@/lib/env");
resetEnvCache();
const svc = await import("@/lib/attempts/service");
const runner = await import("@/lib/evaluation/runner");
const privacy = await import("@/lib/privacy/service");
const { computeAggregates, saveDraft, approveDraft } = await import("@/lib/research/aggregates");
const { buildExport, toCsv } = await import("@/lib/research/export");
const { purgeExpiredText } = await import("@/lib/privacy/retention");
const { getPool, withService } = await import("@/lib/db/pool");

const ROOM = { fields: { mon: "chess", tue: "poetry", wed: "robotics" } };
const SALT = "test-salt-0123456789abcdef";

async function completeAttempt(pid: string, slug: string, answer: { fields: Record<string, string> } | { selected: string[] }) {
  const { id } = await svc.createAttempt(pid, slug);
  await svc.submitFirstResponse(pid, id, sampleSubmission(answer));
  const r = await runner.processNextJob({ attemptId: id, comparator: { kind: "rule_based_demo" } });
  expect(r.status).toBe("ready");
  return id;
}

describe.skipIf(!available)("research data path", () => {
  const consenting: string[] = [];
  let declined: string;

  beforeAll(async () => {
    await resetDatabase();
    // Study setup: reviewed problems + frozen *model* baselines (copied outputs stand in for a real model in tests).
    await raw("update public.problem_versions set review_status = 'independently_reviewed'");
    await raw(`insert into private.ai_baselines (problem_version_id, source, provider, model_id, prompt_version, prompt_hash, schema_version, config_hash, output)
               select problem_version_id, 'model', 'openai', 'test-solver', 'solver-prompt@1', 'h', 'solver-output@1', 'test-config', output
                 from private.ai_baselines where source = 'simulated_demo'`);
    await raw(`insert into private.study_baseline_selection (study_version, problem_version_id, arm, baseline_id)
               select 'study-test', problem_version_id, 'default', id from private.ai_baselines where source = 'model'`);
    for (let i = 0; i < 6; i++) consenting.push(await newParticipant(true));
    declined = await newParticipant(false);
    for (const p of [...consenting, declined]) await completeAttempt(p, "study-room-week", ROOM);
  });
  afterAll(async () => {
    await getPool().end();
    globalThis.__rlPool = undefined;
  });

  it("only consented, study-mode, model-baseline attempts are eligible", async () => {
    const rows = await raw("select participant_id from private.research_eligible_attempts");
    expect(rows).toHaveLength(6);
    expect(rows.map((r) => r.participant_id)).not.toContain(declined);
    // Demo-mode attempts with simulated baselines are never eligible, even with consent.
    await expect(raw(`update public.attempts set study_mode = 'demo' where participant_id = $1`, [consenting[0]])).rejects.toThrow(/immutable/);
  });

  it("aggregates count first exposures and suppress small cells", async () => {
    const agg = await withService((c) => computeAggregates(c, "study-test", 5));
    const logic = agg.domains.find((d) => d.category === "logic")!;
    expect(logic).toMatchObject({ suppressed: false, participants: 6, attempts: 6, both_correct: 6, human_only: 0, ai_only: 0, neither: 0 });
    const strict = await withService((c) => computeAggregates(c, "study-test", 7));
    expect(strict.domains.find((d) => d.category === "logic")).toMatchObject({ suppressed: true, both_correct: null });
  });

  it("AT10: a re-exposed repeat is excluded from first-exposure results", async () => {
    await completeAttempt(consenting[1], "study-room-week", { fields: { mon: "poetry", tue: "chess", wed: "robotics" } });
    const agg = await withService((c) => computeAggregates(c, "study-test", 5));
    expect(agg.domains.find((d) => d.category === "logic")).toMatchObject({ attempts: 6, neither: 0 });
    const exp = await withService((c) => buildExport(c, { studyVersion: "study-test", salt: SALT }));
    const repeat = exp.filter((r) => !r.first_exposure);
    expect(repeat).toHaveLength(1);
    expect(repeat[0].exposure).toBe("previously_revealed");
  });

  it("exports are de-identified and contain no raw text by default", async () => {
    const rows = await withService((c) => buildExport(c, { studyVersion: "study-test", salt: SALT }));
    expect(rows).toHaveLength(7);
    const csv = toCsv(rows as unknown as Record<string, unknown>[]);
    for (const p of [...consenting, declined]) expect(csv).not.toContain(p);
    expect(csv).not.toMatch(/Poetry can't be on Wednesday/);
    expect(rows[0]).toMatchObject({ paired_outcome: "both_correct", baseline_model: "test-solver", study_version: "study-test" });
    expect(rows[0].participant_key).toMatch(/^[0-9a-f]{16}$/);
    await expect(withService((c) => buildExport(c, { studyVersion: "study-test", salt: "short" }))).rejects.toThrow(/EXPORT_SALT/);
  });

  it("insights: drafts are invisible to the public; approved releases are visible", async () => {
    const payload = await withService((c) => computeAggregates(c, "study-test", 5));
    const id = await withService((c) => saveDraft(c, payload));
    expect(await asBrowser(null, "select id from public.published_aggregates")).toHaveLength(0);
    await withService((c) => approveDraft(c, id, "reviewer-A"));
    const visible = await asBrowser(null, "select payload from public.published_aggregates");
    expect(visible).toHaveLength(1);
    expect(JSON.stringify(visible)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/); // no participant ids in public output
    await expect(asBrowser(null, "insert into public.published_aggregates (study_version, min_cell, eligible_participants, eligible_attempts, payload) values ('x', 5, 0, 0, '{}')")).rejects.toThrow(/permission denied/);
  });

  it("AT9: withdrawal removes a participant from unpublished aggregates and exports", async () => {
    const draftId = await withService(async (c) => saveDraft(c, await computeAggregates(c, "study-test", 5)));
    await privacy.withdrawFromResearch(consenting[0]);
    const [draft] = await raw("select status from public.published_aggregates where id = $1", [draftId]);
    expect(draft.status).toBe("stale");
    await expect(withService((c) => approveDraft(c, draftId, "reviewer-A"))).rejects.toThrow(/Rebuild/);
    const agg = await withService((c) => computeAggregates(c, "study-test", 5));
    expect(agg.domains.find((d) => d.category === "logic")).toMatchObject({ participants: 5, attempts: 5 });
    const rows = await withService((c) => buildExport(c, { studyVersion: "study-test", salt: SALT }));
    expect(rows.filter((r) => r.first_exposure)).toHaveLength(5);
    expect(rows).toHaveLength(6); // five first exposures + one flagged repeat from another participant
    // Their own practice result stays available to them.
    const activity = await privacy.getActivity(consenting[0]);
    expect(activity.research.granted).toBe(false);
    expect(activity.attempts).toHaveLength(1);
  });

  it("retention redacts old text but keeps outcomes", async () => {
    const pid = consenting[2];
    const [att] = await raw("select id from public.attempts where participant_id = $1", [pid]);
    await raw("alter table public.first_submissions disable trigger first_submissions_immutable");
    await raw("update public.first_submissions set locked_at = now() - interval '120 days' where attempt_id = $1", [att.id]);
    await raw("alter table public.first_submissions enable trigger first_submissions_immutable");
    const res = await withService((c) => purgeExpiredText(c, { practiceDays: 30, researchDays: 90 }));
    expect(res.redacted).toBe(1);
    const [s] = await raw("select main_approach, alternatives, redacted_at, final_answer from public.first_submissions where attempt_id = $1", [att.id]);
    expect(s.main_approach).toBe("[removed under retention policy]");
    expect(s.alternatives).toBeNull();
    expect(s.final_answer).toEqual(ROOM);
    const [ev] = await raw("select comparison, human_validation from public.evaluations where attempt_id = $1", [att.id]);
    expect(ev.human_validation.status).toBe("correct");
    expect(ev.comparison.findings.every((f: { evidence_excerpt: unknown }) => f.evidence_excerpt === null)).toBe(true);
    // Outside the purge routine the trigger still blocks edits.
    await expect(raw("update public.first_submissions set main_approach = 'x' where attempt_id = $1", [att.id])).rejects.toThrow(/immutable/);
    const view = await svc.getResult(pid, att.id);
    expect(view.submission.redacted).toBe(true);
    expect(view.comparison?.offsets_valid).toBe(false);
  });

  it("deletion removes every participant row and the guest identity", async () => {
    const pid = consenting[3];
    await privacy.deleteAllData(pid);
    for (const t of ["participants where id", "attempts where participant_id", "first_submissions where participant_id", "evaluations where participant_id", "consent_events where participant_id", "revisions where participant_id", "feedback where participant_id"]) {
      expect(await raw(`select 1 from public.${t} = $1`, [pid])).toHaveLength(0);
    }
    expect(await raw("select 1 from auth.users where id = $1", [pid])).toHaveLength(0);
    expect(await raw("select 1 from private.evaluation_jobs j join public.attempts a on a.id = j.attempt_id where a.participant_id = $1", [pid])).toHaveLength(0);
  });
});
