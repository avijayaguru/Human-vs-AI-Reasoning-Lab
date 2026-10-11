import { handle, json, readJson } from "@/lib/http";
import { requireParticipant } from "@/lib/auth/session";
import { SubmitInputSchema, submitFirstResponse } from "@/lib/attempts/service";
import { processNextJob } from "@/lib/evaluation/runner";
import { env } from "@/lib/env";
import { log } from "@/lib/log";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Lock the first response atomically, then make one short, bounded attempt to
 * evaluate it. If evaluation is slow or fails, the job stays queued for the worker;
 * the response is already saved either way.
 */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const participant = await requireParticipant();
  const { id } = await ctx.params;
  const input = await readJson(req, SubmitInputSchema);
  const res = await submitFirstResponse(participant, id, input);

  let evaluation: string = "queued";
  const budget = env().SYNC_EVALUATION_TIMEOUT_MS;
  if (budget > 0) {
    const work = processNextJob({ attemptId: id }).catch((e) => {
      log.error("sync_evaluation_error", e);
      return { status: "failed" as const };
    });
    const timer = new Promise<{ status: "timeout" }>((r) => setTimeout(() => r({ status: "timeout" }), budget));
    const outcome = await Promise.race([work, timer]);
    evaluation = outcome.status === "none" ? "queued" : outcome.status;
  }
  return json({ locked: true, replayed: res.replayed, evaluation }, res.replayed ? 200 : 201);
});
