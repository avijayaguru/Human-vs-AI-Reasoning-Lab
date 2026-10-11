import "server-only";
import crypto from "node:crypto";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";

/** Bearer-token check for admin/cron endpoints. Disabled (404) when no token is configured. */
export function requireAdmin(req: Request) {
  const e = env();
  const tokens = [e.ADMIN_TOKEN, e.CRON_SECRET].filter((t): t is string => !!t);
  if (!tokens.length) throw new AppError(404, "not_found", "Not found.");
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const ok = tokens.some((t) => {
    const a = Buffer.from(t);
    const b = Buffer.from(given);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  });
  if (!ok) throw new AppError(401, "unauthorized", "Unauthorized.");
}
