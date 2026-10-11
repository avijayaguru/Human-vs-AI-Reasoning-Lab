/**
 * Server environment, validated once with Zod. Import only from server code.
 * Only NEXT_PUBLIC_* values may ever reach the browser; nothing here is public.
 */
import { z } from "zod";

const bool = z
  .enum(["true", "false", "1", "0"])
  .optional()
  .transform((v) => v === "true" || v === "1");

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    APP_MODE: z.enum(["demo", "study"]).default("demo"),
    STUDY_VERSION: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,40}$/).default("demo-2026-10"),
    NOTICE_VERSION: z.string().min(1).max(40).default("notice-2026-10-10"),

    DATABASE_URL: z.string().url().default("postgresql://postgres@localhost:54329/reasoning_lab"),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(5),
    DATABASE_SSL: bool,

    AUTH_PROVIDER: z.enum(["local", "supabase"]).default("local"),
    SESSION_SECRET: z.string().min(32).optional(),
    NEXT_PUBLIC_SUPABASE_URL: z.string().url().optional(),
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(10).optional(),
    SUPABASE_SECRET_KEY: z.string().min(10).optional(),

    AI_PROVIDER: z.enum(["mock", "openai"]).default("mock"),
    OPENAI_API_KEY: z.string().min(10).optional(),
    AI_SOLVER_MODEL: z.string().min(1).optional(),
    AI_COMPARATOR_MODEL: z.string().min(1).optional(),
    AI_REASONING_EFFORT: z.enum(["minimal", "low", "medium", "high"]).optional(),
    AI_TEMPERATURE: z.coerce.number().min(0).max(2).optional(),
    AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(20000),
    AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(256).max(32000).default(4000),
    AI_DAILY_TOKEN_BUDGET: z.coerce.number().int().min(0).default(2_000_000),

    SYNC_EVALUATION_TIMEOUT_MS: z.coerce.number().int().min(0).max(60000).default(8000),
    EVALUATION_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),

    MAX_ATTEMPTS_PER_DAY: z.coerce.number().int().min(1).max(500).default(30),
    MAX_GUESTS_PER_IP_PER_HOUR: z.coerce.number().int().min(1).max(1000).default(20),
    MIN_PUBLISHED_CELL: z.coerce.number().int().min(5).default(5),
    RETENTION_PRACTICE_DAYS: z.coerce.number().int().min(1).default(30),
    RETENTION_RESEARCH_DAYS: z.coerce.number().int().min(1).default(90),

    ADMIN_TOKEN: z.string().min(24).optional(),
    CRON_SECRET: z.string().min(16).optional(),
    EXPORT_SALT: z.string().min(16).optional(),
  })
  .superRefine((env, ctx) => {
    if (env.AUTH_PROVIDER === "supabase" && (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)) {
      ctx.addIssue({ code: "custom", path: ["NEXT_PUBLIC_SUPABASE_URL"], message: "Supabase auth needs NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY" });
    }
    if (env.AI_PROVIDER === "openai" && (!env.OPENAI_API_KEY || !env.AI_COMPARATOR_MODEL)) {
      ctx.addIssue({ code: "custom", path: ["OPENAI_API_KEY"], message: "OpenAI mode needs OPENAI_API_KEY and AI_COMPARATOR_MODEL (and AI_SOLVER_MODEL to generate baselines)" });
    }
    if (env.APP_MODE === "study") {
      if (env.AI_PROVIDER !== "openai") ctx.addIssue({ code: "custom", path: ["AI_PROVIDER"], message: "Study mode requires a live AI provider; demo comparisons can never be study data" });
      if (env.STUDY_VERSION.startsWith("demo")) ctx.addIssue({ code: "custom", path: ["STUDY_VERSION"], message: "Study mode needs a non-demo STUDY_VERSION (e.g. study-v1)" });
    }
  });

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  // Treat empty values (e.g. `OPENAI_API_KEY=` copied from .env.example) as unset.
  const raw = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v !== ""));
  const parsed = EnvSchema.safeParse(raw);
  if (!parsed.success) {
    // Report variable names only — never values, which may be secrets.
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  cached = parsed.data;
  return cached;
}

/** For tests that change process.env between cases. */
export function resetEnvCache() {
  cached = null;
}

const DEV_SESSION_SECRET = "dev-only-insecure-session-secret-change-me-0000";
/** Checked when a session is actually signed/verified, so `next build` doesn't need runtime secrets. */
export function sessionSecret(): string {
  const e = env();
  if (e.SESSION_SECRET) return e.SESSION_SECRET;
  if (e.NODE_ENV === "production" && process.env.ALLOW_DEV_SESSION_SECRET !== "1") {
    throw new Error("SESSION_SECRET (32+ chars) is required for AUTH_PROVIDER=local in production");
  }
  return DEV_SESSION_SECRET;
}
