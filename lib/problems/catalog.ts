import "server-only";
import { withAnon, withService } from "@/lib/db/pool";
import { env } from "@/lib/env";
import type { CategoryId, PublicPayload, PublicProblem } from "./types";

export interface FamilyCard {
  family_id: string;
  slug: string;
  title: string;
  summary: string;
  category: CategoryId;
  difficulty: "easy" | "moderate";
  est_minutes: number;
  variants: number;
}

const PUBLIC_COLUMNS = "id, family_id, slug, version, variant, category, difficulty, est_minutes, title, public_payload, provenance";

/** Families currently offered. Read as `anon`, so only public, published data is reachable. */
export async function listFamilies(): Promise<FamilyCard[]> {
  const rows = await withAnon(async (c) => (await c.query<PublicProblem>(`select ${PUBLIC_COLUMNS} from public.problem_versions order by family_id, version desc, variant`)).rows);
  const allowed = await offeredVersionIds();
  const byFamily = new Map<string, PublicProblem[]>();
  for (const r of rows) if (allowed.has(r.id)) byFamily.set(r.family_id, [...(byFamily.get(r.family_id) ?? []), r]);
  const cards: FamilyCard[] = [];
  for (const [family_id, versions] of byFamily) {
    const latest = Math.max(...versions.map((v) => v.version));
    const current = versions.filter((v) => v.version === latest);
    const v = current[0];
    cards.push({
      family_id,
      slug: v.slug,
      title: v.title,
      summary: (v.public_payload as PublicPayload).summary,
      category: v.category,
      difficulty: v.difficulty,
      est_minutes: v.est_minutes,
      variants: current.length,
    });
  }
  const order: Record<string, number> = { logic: 0, debugging: 1, community: 2 };
  return cards.sort((a, b) => (order[a.category] ?? 9) - (order[b.category] ?? 9) || a.est_minutes - b.est_minutes || a.title.localeCompare(b.title));
}

/** In study mode only independently reviewed versions with a frozen baseline are offered. */
export async function offeredVersionIds(): Promise<Set<string>> {
  const e = env();
  return withService(async (c) => {
    const r = await c.query<{ id: string }>(
      `select p.id from public.problem_versions p
        where p.status = 'published'
          and exists (select 1 from private.study_baseline_selection s where s.study_version = $1 and s.problem_version_id = p.id)
          and ($2::boolean = false or p.review_status = 'independently_reviewed')`,
      [e.STUDY_VERSION, e.APP_MODE === "study"],
    );
    return new Set(r.rows.map((x) => x.id));
  });
}

export async function familyBySlug(slug: string): Promise<{ card: FamilyCard; versions: PublicProblem[] } | null> {
  const families = await listFamilies();
  const card = families.find((f) => f.slug === slug);
  if (!card) return null;
  const allowed = await offeredVersionIds();
  const versions = await withAnon(async (c) =>
    (await c.query<PublicProblem>(`select ${PUBLIC_COLUMNS} from public.problem_versions where family_id = $1 order by version desc, variant`, [card.family_id])).rows.filter((v) => allowed.has(v.id)),
  );
  return { card, versions };
}
