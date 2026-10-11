import "server-only";
/**
 * Consent, withdrawal, deletion and the "My activity" view.
 * Consent is an append-only log; the latest event per purpose is the current choice.
 * Research reuse is optional — practice works either way.
 */
import crypto from "node:crypto";
import { withService, withUser } from "@/lib/db/pool";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";

export async function createParticipant(id: string, consent: { ai_processing: boolean; research_reuse: boolean }) {
  if (!consent.ai_processing) throw new AppError(400, "consent_required", "Comparisons need permission to process your response.");
  const notice = env().NOTICE_VERSION;
  await withService(async (c) => {
    await c.query(`insert into public.participants (id, pseudonym) values ($1, $2) on conflict (id) do nothing`, [id, `guest-${crypto.randomBytes(3).toString("hex")}`]);
    await c.query(
      `insert into public.consent_events (participant_id, purpose, granted, notice_version) values ($1,'ai_processing',true,$3), ($1,'research_reuse',$2,$3)`,
      [id, consent.research_reuse, notice],
    );
  });
}

export async function setResearchConsent(participantId: string, granted: boolean) {
  await withService(async (c) => {
    await c.query(`insert into public.consent_events (participant_id, purpose, granted, notice_version) values ($1,'research_reuse',$2,$3)`, [participantId, granted, env().NOTICE_VERSION]);
    if (granted) {
      await c.query(`update public.participants set research_withdrawn_at = null where id = $1`, [participantId]);
    }
  });
}

/**
 * Withdrawal: stops all future research use of this participant's attempts. The
 * research view filters them out immediately, unpublished aggregate drafts are marked
 * stale so they must be rebuilt, and already-approved public releases are left as
 * they are (documented: they cannot always be retracted).
 */
export async function withdrawFromResearch(participantId: string) {
  await withService(async (c) => {
    await c.query(`update public.participants set research_withdrawn_at = now() where id = $1`, [participantId]);
    await c.query(`insert into public.consent_events (participant_id, purpose, granted, notice_version) values ($1,'research_reuse',false,$2)`, [participantId, env().NOTICE_VERSION]);
    await c.query(`update public.published_aggregates set status = 'stale' where status = 'draft'`);
  });
  log.info("research_withdrawn", {});
}

/** Deletes every row tied to the participant (cascades) and the guest identity. */
export async function deleteAllData(participantId: string) {
  await withService(async (c) => {
    await c.query(`update public.published_aggregates set status = 'stale' where status = 'draft'`);
    await c.query(`delete from public.participants where id = $1`, [participantId]);
    if (env().AUTH_PROVIDER === "local") await c.query(`delete from auth.users where id = $1`, [participantId]);
  });
  const e = env();
  if (e.AUTH_PROVIDER === "supabase" && e.SUPABASE_SECRET_KEY && e.NEXT_PUBLIC_SUPABASE_URL) {
    try {
      const { createClient } = await import("@supabase/supabase-js");
      const admin = createClient(e.NEXT_PUBLIC_SUPABASE_URL, e.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
      await admin.auth.admin.deleteUser(participantId);
    } catch (err) {
      log.error("auth_user_delete_failed", err);
    }
  }
  log.info("participant_deleted", {});
}

export interface ActivityView {
  pseudonym: string;
  created_at: string;
  research: { granted: boolean; withdrawn_at: string | null; notice_version: string | null };
  attempts: {
    id: string;
    title: string;
    category: string;
    state: string;
    exposure: string;
    study_mode: string;
    started_at: string;
    submitted_at: string | null;
    human_status: string | null;
    ai_status: string | null;
  }[];
}

export async function getActivity(participantId: string): Promise<ActivityView> {
  return withUser(participantId, async (c) => {
    const p = await c.query(`select pseudonym, created_at, research_withdrawn_at from public.participants where id = $1`, [participantId]);
    if (!p.rowCount) throw new AppError(401, "no_session", "Please start a guest session first.");
    const consent = await c.query(
      `select granted, notice_version from public.consent_events where participant_id = $1 and purpose = 'research_reuse' order by created_at desc, id desc limit 1`,
      [participantId],
    );
    const attempts = await c.query(
      `select a.id, pv.title, pv.category, a.state, a.exposure, a.study_mode, a.started_at, a.submitted_at,
              e.human_validation->>'status' as human_status, e.ai_validation->>'status' as ai_status
         from public.attempts a
         join public.problem_versions pv on pv.id = a.problem_version_id
         left join public.evaluations e on e.attempt_id = a.id
        order by a.started_at desc limit 100`,
    );
    return {
      pseudonym: p.rows[0].pseudonym,
      created_at: p.rows[0].created_at,
      research: { granted: !!consent.rows[0]?.granted && !p.rows[0].research_withdrawn_at, withdrawn_at: p.rows[0].research_withdrawn_at, notice_version: consent.rows[0]?.notice_version ?? null },
      attempts: attempts.rows,
    };
  });
}
