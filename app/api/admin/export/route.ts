import { NextResponse } from "next/server";
import { handle } from "@/lib/http";
import { requireAdmin } from "@/lib/admin";
import { withService } from "@/lib/db/pool";
import { env } from "@/lib/env";
import { buildExport, toCsv } from "@/lib/research/export";
import { AppError } from "@/lib/errors";

export const dynamic = "force-dynamic";

/** Admin-only de-identified export of eligible, consented attempts (no raw text). */
export const GET = handle(async (req: Request) => {
  requireAdmin(req);
  const e = env();
  if (!e.EXPORT_SALT) throw new AppError(503, "export_disabled", "Set EXPORT_SALT to enable exports.");
  const url = new URL(req.url);
  const rows = await withService((c) => buildExport(c, { studyVersion: url.searchParams.get("study_version") ?? e.STUDY_VERSION, salt: e.EXPORT_SALT! }));
  const csv = url.searchParams.get("format") === "csv";
  return new NextResponse(csv ? toCsv(rows as unknown as Record<string, unknown>[]) : JSON.stringify(rows, null, 2), {
    headers: { "Content-Type": csv ? "text/csv" : "application/json", "Cache-Control": "private, no-store" },
  });
});
