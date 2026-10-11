import { handle, json } from "@/lib/http";
import { requireAdmin } from "@/lib/admin";
import { drainJobs } from "@/lib/evaluation/runner";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Cron/manual worker: processes due evaluation jobs. */
async function run(req: Request) {
  requireAdmin(req);
  const results = await drainJobs(10);
  return json({ processed: results.length, results: results.map((r) => ({ status: r.status, ...("code" in r ? { code: r.code } : {}) })) });
}
export const GET = handle(run);
export const POST = handle(run);
