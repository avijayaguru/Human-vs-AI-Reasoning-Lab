/** Process due evaluation jobs once (manual retry worker). Production uses the cron endpoint. */
import "./_env";
import { drainJobs } from "@/lib/evaluation/runner";
import { getPool } from "@/lib/db/pool";

drainJobs(Number(process.argv[2] ?? 50))
  .then((r) => console.log(JSON.stringify({ processed: r.length, results: r }, null, 2)))
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => getPool().end());
