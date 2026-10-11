import { handle, json } from "@/lib/http";
import { requireParticipant } from "@/lib/auth/session";
import { withdrawFromResearch } from "@/lib/privacy/service";

export const dynamic = "force-dynamic";

/** Withdraw from research use. Practice and your own results remain available. */
export const POST = handle(async () => {
  const participant = await requireParticipant();
  await withdrawFromResearch(participant);
  return json({ withdrawn: true });
});
