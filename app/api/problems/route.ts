import { handle, json } from "@/lib/http";
import { listFamilies } from "@/lib/problems/catalog";
import { CATEGORIES } from "@/lib/problems/categories";

export const dynamic = "force-dynamic";

/** Public catalogue: statements and options only — never keys, baselines, or rubrics. */
export const GET = handle(async () => {
  const families = await listFamilies();
  return json({
    categories: CATEGORIES.map(({ id, label, blurb, status }) => ({ id, label, blurb, status })),
    families,
  });
});
