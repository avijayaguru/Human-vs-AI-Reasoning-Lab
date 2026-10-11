/** Daily retention job. --dry-run reports counts only. See lib/privacy/retention.ts. */
import "./_env";
import { getPool, withService } from "@/lib/db/pool";
import { env } from "@/lib/env";
import { purgeExpiredText } from "@/lib/privacy/retention";

const dryRun = process.argv.includes("--dry-run");
withService((c) => purgeExpiredText(c, { practiceDays: env().RETENTION_PRACTICE_DAYS, researchDays: env().RETENTION_RESEARCH_DAYS, dryRun }))
  .then((r) => console.log(`${r.due} submission(s) due; ${r.redacted} redacted${dryRun ? " (dry run)" : ""}`))
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => getPool().end());
