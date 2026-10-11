import { z } from "zod";
import { handle, json, readJson } from "@/lib/http";
import { requireParticipant } from "@/lib/auth/session";
import { setResearchConsent } from "@/lib/privacy/service";

export const dynamic = "force-dynamic";

const Body = z.object({ granted: z.boolean() });

export const POST = handle(async (req: Request) => {
  const participant = await requireParticipant();
  const { granted } = await readJson(req, Body);
  await setResearchConsent(participant, granted);
  return json({ research_reuse: granted });
});
