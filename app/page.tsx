import Link from "next/link";
import { ArrowRight, Lock, PenLine, Quote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CategoryIcon } from "@/components/category-icon";
import { CATEGORIES } from "@/lib/problems/categories";

const STEPS = [
  { icon: PenLine, title: "Think first", body: "Solve a short problem and write how you approached it — bullet points are fine." },
  { icon: Lock, title: "Lock it in", body: "Your first response is saved permanently before anything is revealed, so it stays your own." },
  { icon: Quote, title: "Compare second", body: "See an answer check and an AI explanation side by side, with exact quotes showing what each one stated." },
];

export default function Home() {
  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6">
      <section className="grid gap-10 py-14 sm:py-20 lg:grid-cols-[1.15fr_0.85fr] lg:items-center">
        <div className="motion-safe:animate-[rise_400ms_ease-out]">
          <p className="mb-4 text-sm font-semibold uppercase tracking-[0.14em] text-human-ink">Reasoning Lab</p>
          <h1 className="text-4xl font-semibold leading-[1.08] text-navy sm:text-6xl">
            Think first.
            <br />
            <span className="text-navy-soft">Compare second.</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-navy-soft">
            Work through a logic puzzle, a bug, or a community planning decision. Then see what your explanation and an independent AI explanation each
            noticed — and what each one left unstated.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link href="/challenges">
                Try a challenge <ArrowRight />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/privacy">How your data is used</Link>
            </Button>
          </div>
        </div>

        <figure aria-label="Example comparison, illustrative only" className="rounded-3xl border border-line bg-paper p-5 shadow-[0_12px_40px_-24px_rgba(19,35,63,0.35)] sm:p-6">
          <figcaption className="mb-4 flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-navy-muted">
            <span>Example result</span>
            <Badge variant="neutral">Illustrative only</Badge>
          </figcaption>
          <div className="space-y-3 text-[15px]">
            <div className="rounded-xl border border-human/25 bg-human-soft p-3.5">
              <p className="mb-1 text-xs font-bold uppercase tracking-wide text-human-ink">You</p>
              <p className="text-navy">“Two guests use wheelchairs, so I ruled out the hall with front steps.”</p>
            </div>
            <div className="rounded-xl border border-ai/25 bg-ai-soft p-3.5">
              <p className="mb-1 text-xs font-bold uppercase tracking-wide text-ai-ink">AI explanation</p>
              <p className="text-navy">“Summit Arts Loft is the cheapest remaining option and only a 2-minute walk from transit.”</p>
            </div>
            <p className="rounded-xl border border-line bg-ivory p-3.5 text-sm text-navy-soft">
              Your plan kept the step-free entrance requirement. The AI explanation chose a venue that breaks it, and did not state the requirement.
            </p>
          </div>
        </figure>
      </section>

      <section aria-labelledby="how" className="border-t border-line py-14">
        <h2 id="how" className="text-2xl font-semibold text-navy sm:text-3xl">How it works</h2>
        <ol className="mt-8 grid gap-4 sm:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.title} className="rounded-2xl border border-line bg-paper p-5">
              <div className="mb-3 flex items-center gap-3">
                <span aria-hidden className="inline-flex size-9 items-center justify-center rounded-full bg-ivory-deep text-navy">
                  <s.icon className="size-4" />
                </span>
                <span className="text-xs font-bold uppercase tracking-wide text-navy-muted">Step {i + 1}</span>
              </div>
              <h3 className="text-lg font-semibold text-navy">{s.title}</h3>
              <p className="mt-1 text-[15px] text-navy-soft">{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="cats" className="border-t border-line py-14">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 id="cats" className="text-2xl font-semibold text-navy sm:text-3xl">Challenge categories</h2>
          <Link href="/challenges" className="text-sm font-semibold text-navy underline underline-offset-4 hover:text-human-ink">
            Browse all challenges
          </Link>
        </div>
        <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {CATEGORIES.map((c) => (
            <li key={c.id} className={`flex gap-4 rounded-2xl border border-line p-5 ${c.status === "available" ? "bg-paper" : "bg-ivory-deep/60"}`}>
              <CategoryIcon category={c.id} />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-sans text-base font-bold text-navy">{c.label}</h3>
                  {c.status === "coming_soon" && <Badge>Coming soon</Badge>}
                </div>
                <p className="mt-1 text-sm text-navy-soft">{c.blurb}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="data" className="border-t border-line py-14">
        <div className="grid gap-8 lg:grid-cols-[0.8fr_1.2fr]">
          <h2 id="data" className="text-2xl font-semibold text-navy sm:text-3xl">What happens to your answers</h2>
          <ul className="space-y-3 text-[15px] text-navy-soft">
            <li><strong className="text-navy">No account details.</strong> You get a random guest ID. We never ask for your name, school, email, or birth date.</li>
            <li><strong className="text-navy">Processing for the comparison.</strong> In the live study, your written explanation is sent to an AI provider to compare it with the AI explanation. This is required for the comparison to work.</li>
            <li><strong className="text-navy">Research use is optional.</strong> You can practise without it, change your mind any time, withdraw, or delete everything from My activity.</li>
            <li><strong className="text-navy">Nothing is ranked.</strong> There is no intelligence score. Results describe what was written, not what anyone thought.</li>
          </ul>
        </div>
      </section>
    </div>
  );
}
