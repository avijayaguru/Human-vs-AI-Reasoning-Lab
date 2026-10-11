import { handle, json } from "@/lib/http";
import { requireParticipant } from "@/lib/auth/session";
import { getResult } from "@/lib/attempts/service";
import { processNextJob, requeueForRetry } from "@/lib/evaluation/runner";
import { AppError } from "@/lib/errors";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Re-run a failed evaluation. The first response stays locked; attempts are bounded. */
export const POST = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const participant = await requireParticipant();
  const { id } = await ctx.params;
  const view = await getResult(participant, id); // ownership + lock check
  if (view.evaluation_state === "ready") return json({ evaluation: "ready" });
  if (view.evaluation_state === "failed_needs_retry") {
    const ok = await requeueForRetry(id);
    if (!ok) throw new AppError(429, "retry_limit", "This comparison has been retried several times. Your response is saved; we'll look into it.");
  }
  const timer = new Promise<{ status: "timeout" }>((r) => setTimeout(() => r({ status: "timeout" }), env().SYNC_EVALUATION_TIMEOUT_MS));
  const outcome = await Promise.race([processNextJob({ attemptId: id }), timer]);
  return json({ evaluation: outcome.status === "none" ? "scheduled" : outcome.status });
});
