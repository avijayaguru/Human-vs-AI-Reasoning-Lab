"use client";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

interface Row {
  label: string;
  both_correct: number | null;
  human_only: number | null;
  ai_only: number | null;
  neither: number | null;
}

/** Grouped bars of absolute counts (never percentages alone). Suppressed cells are omitted, not zeroed. */
export function InsightsChart({ rows }: { rows: Row[] }) {
  if (!rows.length) return null;
  return (
    <figure className="rounded-2xl border border-line bg-paper p-4 sm:p-6">
      <figcaption className="mb-4 text-sm font-semibold text-navy">First-attempt outcomes by domain (counts of attempts)</figcaption>
      <div className="h-72 w-full" role="img" aria-label="Bar chart of paired outcomes per domain; the same numbers are in the table below.">
        <ResponsiveContainer>
          <BarChart data={rows} margin={{ top: 4, right: 8, bottom: 4, left: -16 }}>
            <CartesianGrid vertical={false} stroke="#e7e0d0" />
            <XAxis dataKey="label" tick={{ fill: "#3d4b66", fontSize: 13 }} axisLine={{ stroke: "#cfc6b2" }} tickLine={false} />
            <YAxis allowDecimals={false} tick={{ fill: "#66708a", fontSize: 12 }} axisLine={false} tickLine={false} />
            <Tooltip cursor={{ fill: "#f3eee2" }} />
            <Legend wrapperStyle={{ fontSize: 13 }} />
            <Bar dataKey="both_correct" name="Both correct" fill="#13233f" radius={[4, 4, 0, 0]} />
            <Bar dataKey="human_only" name="Only the person" fill="#0b7a72" radius={[4, 4, 0, 0]} />
            <Bar dataKey="ai_only" name="Only the AI" fill="#6a3fc8" radius={[4, 4, 0, 0]} />
            <Bar dataKey="neither" name="Neither" fill="#a39a86" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}
