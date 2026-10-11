import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { FlaskConical } from "lucide-react";
import { env } from "@/lib/env";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Reasoning Lab — Think first. Compare second.", template: "%s · Reasoning Lab" },
  description: "Solve a short problem, explain your approach, then compare it with an independent AI explanation — with quotes, not scores.",
  robots: { index: false },
};

export const viewport: Viewport = { themeColor: "#fbf8f1", width: "device-width", initialScale: 1 };

const NAV = [
  { href: "/challenges", label: "Challenges" },
  { href: "/insights", label: "Insights" },
  { href: "/activity", label: "My activity" },
  { href: "/privacy", label: "Privacy" },
];

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const mode = env().APP_MODE;
  const aiMode = env().AI_PROVIDER;
  return (
    <html lang="en">
      <body className="flex min-h-dvh flex-col">
        <a href="#main" className="sr-only z-50 rounded-full bg-navy px-4 py-2 text-ivory focus:not-sr-only focus:fixed focus:left-4 focus:top-4">
          Skip to content
        </a>
        {mode === "demo" && (
          <div role="note" className="border-b border-warn/25 bg-warn-soft px-4 py-2 text-center text-[13px] text-warn">
            <strong>Demo mode.</strong> AI explanations here are hand-written simulations, and comparisons use a {aiMode === "openai" ? "live model" : "rule-based demo comparator"}. Nothing in demo mode counts as research data.
          </div>
        )}
        <header className="border-b border-line bg-ivory/90 backdrop-blur supports-[backdrop-filter]:bg-ivory/75">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
            <Link href="/" className="flex items-center gap-2 rounded-md font-display text-lg font-semibold text-navy">
              <span aria-hidden className="inline-flex size-8 items-center justify-center rounded-lg bg-navy text-ivory">
                <FlaskConical className="size-4" />
              </span>
              Reasoning Lab
            </Link>
            <nav aria-label="Main" className="-mx-2 flex flex-wrap items-center">
              {NAV.map((n) => (
                <Link key={n.href} href={n.href} className="rounded-full px-3 py-2 text-sm font-semibold text-navy-soft hover:bg-ivory-deep hover:text-navy">
                  {n.label}
                </Link>
              ))}
            </nav>
          </div>
        </header>
        <main id="main" className="flex-1">
          {children}
        </main>
        <footer className="border-t border-line">
          <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-[13px] text-navy-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <p>A student research project. Comparisons describe written explanations, not intelligence.</p>
            <p>
              <Link href="/privacy" className="underline underline-offset-2 hover:text-navy">How your data is used</Link>
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
