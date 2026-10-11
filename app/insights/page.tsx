import type { Metadata } from "next";
import Link from "next/link";
import { BarChart3 } from "lucide-react";
import { withAnon } from "@/lib/db/pool";
import type { AggregatePayload } from "@/lib/research/aggregates";
import { InsightsChart } from "@/components/insights-chart";
import { Badge } from "@/components/ui/badge";

export const metadata: Metadata = { title: "Insights" };
export const dynamic = "force-dynamic";

const CAT: Record<string, string> = { logic: "Logic", debugging: "Debugging", community: "Community planning" };

export default async function InsightsPage() {
  let releases: { id: string; study_version: string; payload: AggregatePayload; approved_at: string }[] = [];
  let failed = false;
  try {
    releases = await withAnon(async (c) => (await c.query(`select id, study_version, payload, approved_at from public.published_aggregates order by approved_at desc limit 1`)).rows);
  } catch {
    failed = true;
  }
  const latest = releases[0];

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-14">
      <h1 className="text-3xl font-semibold text-navy sm:text-4xl">Insights</h1>
      <p className="mt-3 max-w-2xl text-navy-soft">
        When does a person’s first answer succeed where the AI answer fails — and the reverse? Results are shown per task domain, for one specified model, only from
        consented first attempts, and only after a reviewer approves the release.
      </p>

      {failed && (
        <div role="alert" className="mt-8 rounded-2xl border border-bad/30 bg-bad-soft p-5 text-bad">Insights couldn’t be loaded right now.</div>
      )}

      {!failed && !latest && (
        <div className="mt-10 flex flex-col items-center rounded-2xl border border-dashed border-line-strong bg-paper px-6 py-14 text-center">
          <BarChart3 aria-hidden className="size-9 text-navy-muted" />
          <h2 className="mt-4 text-xl font-semibold text-navy">No results published yet</h2>
          <p className="mt-2 max-w-lg text-[15px] text-navy-soft">
            Results appear here only after enough people have taken part in the study, each domain has at least the minimum number of participants, and a reviewer has
            checked the numbers. Demo-mode and practice attempts are never counted.
          </p>
          <Link href="/challenges" className="mt-6 text-sm font-semibold text-navy underline underline-offset-4">Try a challenge instead</Link>
        </div>
      )}

      {latest && (
        <section className="mt-10 space-y-6" aria-labelledby="release-h">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="release-h" className="text-xl font-semibold text-navy">Study {latest.study_version}</h2>
            <Badge variant="ok">Reviewed release</Badge>
            <span className="text-sm text-navy-muted">approved {new Date(latest.approved_at).toLocaleDateString()}</span>
          </div>
          <p className="text-sm text-navy-soft">
            {latest.payload.totals.participants} participants · {latest.payload.totals.attempts} first attempts (participants and attempts are counted separately; one person can
            contribute several attempts).
          </p>
          <InsightsChart rows={latest.payload.domains.filter((d) => !d.suppressed).map((d) => ({ ...d, label: CAT[d.category] ?? d.category }))} />
          <div className="overflow-x-auto rounded-2xl border border-line bg-paper">
            <table className="w-full min-w-[640px] text-left text-sm">
              <caption className="sr-only">Paired outcomes by domain</caption>
              <thead>
                <tr className="border-b border-line text-navy-muted">
                  {["Domain", "Participants", "Attempts", "Both correct", "Only the person", "Only the AI", "Neither"].map((h) => (
                    <th key={h} scope="col" className="px-4 py-3 font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {latest.payload.domains.map((d) => (
                  <tr key={d.category} className="border-b border-line last:border-0">
                    <th scope="row" className="px-4 py-3 font-semibold text-navy">{CAT[d.category] ?? d.category}</th>
                    {d.suppressed ? (
                      <td colSpan={6} className="px-4 py-3 text-navy-muted">Hidden — fewer than {latest.payload.min_cell} participants or attempts</td>
                    ) : (
                      [d.participants, d.attempts, d.both_correct, d.human_only, d.ai_only, d.neither].map((v, i) => (
                        <td key={i} className="px-4 py-3 tabular-nums text-navy">{v === null ? `<${latest.payload.min_cell}` : v}</td>
                      ))
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-1 text-sm text-navy-soft">
            {latest.payload.notes.map((n) => <li key={n}>• {n}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
}
