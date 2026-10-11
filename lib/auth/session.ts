import "server-only";
/**
 * Pseudonymous guest sessions.
 *
 * AUTH_PROVIDER=local    — signed, httpOnly cookie holding a random user id (dev/demo).
 * AUTH_PROVIDER=supabase — Supabase anonymous sign-in; the user id comes from a
 *                          verified Supabase session (auth.getUser()).
 *
 * Either way the app only ever learns a random UUID. No names, emails, schools or
 * birth dates are requested.
 */
import crypto from "node:crypto";
import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { createServerClient } from "@supabase/ssr";
import { env, sessionSecret } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { withService } from "@/lib/db/pool";

const COOKIE = "rl_session";
const MAX_AGE = 60 * 60 * 24 * 30;

function key() {
  return new TextEncoder().encode(sessionSecret());
}

async function supabaseClient() {
  const e = env();
  const store = await cookies();
  return createServerClient(e.NEXT_PUBLIC_SUPABASE_URL!, e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, options);
        } catch {
          /* called from a Server Component: cookies are read-only there; middleware refreshes them */
        }
      },
    },
  });
}

/** Returns the verified user id, or null. Does not create anything. */
export async function currentUserId(): Promise<string | null> {
  if (env().AUTH_PROVIDER === "supabase") {
    const sb = await supabaseClient();
    const { data } = await sb.auth.getUser();
    return data.user?.id ?? null;
  }
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"], issuer: "reasoning-lab" });
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

/** Verified user id whose participant record still exists (deleted users are signed out). */
export async function currentParticipantId(): Promise<string | null> {
  const id = await currentUserId();
  if (!id) return null;
  const exists = await withService((c) => c.query("select 1 from public.participants where id = $1", [id]));
  return exists.rowCount ? id : null;
}

export async function requireParticipant(): Promise<string> {
  const id = await currentParticipantId();
  if (!id) throw new AppError(401, "no_session", "Please start a guest session first.");
  return id;
}

/* ---------------------------------------------------------- guest creation */

const ipHits = new Map<string, number[]>();
/** Best-effort per-instance limiter; production also relies on Supabase's anonymous sign-in limits and CAPTCHA. */
export function allowGuestCreation(ip: string): boolean {
  const now = Date.now();
  const hits = (ipHits.get(ip) ?? []).filter((t) => now - t < 3_600_000);
  if (hits.length >= env().MAX_GUESTS_PER_IP_PER_HOUR) return false;
  hits.push(now);
  ipHits.set(ip, hits);
  return true;
}

export async function createGuestIdentity(captchaToken?: string): Promise<string> {
  const e = env();
  if (e.AUTH_PROVIDER === "supabase") {
    const sb = await supabaseClient();
    const { data, error } = await sb.auth.signInAnonymously(captchaToken ? { options: { captchaToken } } : undefined);
    if (error || !data.user) throw new AppError(429, "guest_unavailable", "We couldn't start a guest session right now. Please try again shortly.");
    return data.user.id;
  }
  const id = crypto.randomUUID();
  await withService((c) => c.query("insert into auth.users (id, is_anonymous) values ($1, true)", [id]));
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(id)
    .setIssuer("reasoning-lab")
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(key());
  (await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: e.NODE_ENV === "production", path: "/", maxAge: MAX_AGE });
  return id;
}

export async function endSession() {
  if (env().AUTH_PROVIDER === "supabase") {
    const sb = await supabaseClient();
    await sb.auth.signOut();
    return;
  }
  (await cookies()).delete(COOKIE);
}
