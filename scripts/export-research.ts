/**
 * Admin-only de-identified export of eligible, consented attempts.
 *   EXPORT_SALT=... npm run export:research            # writes exports/<study>-<date>.{csv,json}
 *   npm run export:research -- --include-text           # only with documented approval
 */
import "./_env";
import fs from "node:fs";
import path from "node:path";
import { getPool, withService } from "@/lib/db/pool";
import { env } from "@/lib/env";
import { buildExport, buildFunnel, toCsv } from "@/lib/research/export";

async function main() {
  const e = env();
  if (!e.EXPORT_SALT) throw new Error("Set EXPORT_SALT (16+ random characters, kept secret and constant for a study).");
  const includeText = process.argv.includes("--include-text");
  const rows = await withService((c) => buildExport(c, { studyVersion: e.STUDY_VERSION, salt: e.EXPORT_SALT!, includeText }));
  fs.mkdirSync("exports", { recursive: true });
  const base = path.join("exports", `${e.STUDY_VERSION}-${new Date().toISOString().slice(0, 10)}`);
  fs.writeFileSync(`${base}.json`, JSON.stringify(rows, null, 2));
  fs.writeFileSync(`${base}.csv`, toCsv(rows as unknown as Record<string, unknown>[]));
  const funnel = await withService((c) => buildFunnel(c, e.STUDY_VERSION));
  fs.writeFileSync(`${base}-funnel.csv`, toCsv(funnel));
  console.log(`${rows.length} eligible attempt(s) → ${base}.csv / .json${includeText ? " (INCLUDES TEXT)" : ""}`);
}
main().catch((err) => { console.error(err.message); process.exitCode = 1; }).finally(() => getPool().end());
