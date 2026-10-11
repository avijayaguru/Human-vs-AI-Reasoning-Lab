/**
 * Build a DRAFT aggregate release from eligible data (never public), then approve it
 * after review. Withdrawals mark drafts stale; rebuild before approving.
 *
 *   npm run insights:build                         # create draft, print it
 *   npm run insights:build -- --approve <id> --by <reviewer-code>
 */
import "./_env";
import { getPool, withService } from "@/lib/db/pool";
import { env } from "@/lib/env";
import { approveDraft, computeAggregates, saveDraft } from "@/lib/research/aggregates";

const args = process.argv.slice(2);
async function main() {
  const e = env();
  await withService(async (c) => {
    if (args.includes("--approve")) {
      const id = args[args.indexOf("--approve") + 1];
      const by = args.includes("--by") ? args[args.indexOf("--by") + 1] : null;
      if (!by) throw new Error("--by <reviewer-code> is required");
      await approveDraft(c, id, by);
      console.log(`approved ${id}`);
      return;
    }
    const payload = await computeAggregates(c, e.STUDY_VERSION, e.MIN_PUBLISHED_CELL);
    const id = await saveDraft(c, payload);
    console.log(JSON.stringify({ draft_id: id, ...payload }, null, 2));
    console.log(`\nReview the numbers, then: npm run insights:build -- --approve ${id} --by <reviewer-code>`);
  });
}
main().catch((err) => { console.error(err.message); process.exitCode = 1; }).finally(() => getPool().end());
