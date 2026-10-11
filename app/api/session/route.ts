import { z } from "zod";
import { clientIp, handle, json, readJson } from "@/lib/http";
import { allowGuestCreation, createGuestIdentity, currentParticipantId } from "@/lib/auth/session";
import { createParticipant } from "@/lib/privacy/service";
import { AppError } from "@/lib/errors";

export const dynamic = "force-dynamic";

const Body = z.object({
  consent: z.object({ ai_processing: z.literal(true), research_reuse: z.boolean() }),
  captcha_token: z.string().max(4000).optional(),
});

/** Start a pseudonymous guest session, recording separate consent choices. */
export const POST = handle(async (req: Request) => {
  const existing = await currentParticipantId();
  if (existing) return json({ participant: "existing" });
  const body = await readJson(req, Body);
  if (!allowGuestCreation(clientIp(req))) throw new AppError(429, "rate_limited", "Too many new sessions from this network. Please try again later.");
  const id = await createGuestIdentity(body.captcha_token);
  await createParticipant(id, body.consent);
  return json({ participant: "created" }, 201);
});

export const GET = handle(async () => {
  const id = await currentParticipantId();
  return json({ signed_in: !!id });
});
