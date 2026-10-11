import type { Metadata } from "next";
import { env } from "@/lib/env";

export const metadata: Metadata = { title: "Privacy notice" };
export const dynamic = "force-dynamic";

/** Plain-language, versioned notice. Keep in sync with docs/privacy-notice.md. */
export default function PrivacyPage() {
  const e = env();
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
      <p className="text-sm font-semibold text-navy-muted">Notice version {e.NOTICE_VERSION}</p>
      <h1 className="mt-1 text-3xl font-semibold text-navy sm:text-4xl">How your data is used</h1>
      <div className="mt-8 space-y-8 text-[16px] leading-relaxed text-navy-soft">
        <section>
          <h2 className="text-xl font-semibold text-navy">Who runs this</h2>
          <p className="mt-2">Reasoning Lab is a student research project. It is not a commercial service and has not been reviewed by an ethics board unless a study page says so.</p>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-navy">What we collect</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>A random guest ID (pseudonymous — not fully anonymous, because your attempts are linked to it).</li>
            <li>Your answers, explanations, optional confidence, revisions and feedback, with server timestamps.</li>
            <li>Your consent choices and their dates.</li>
          </ul>
          <p className="mt-2">We don’t ask for your name, email, school, contact details or exact birth date. Please don’t include personal details in your explanations.</p>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-navy">Two separate permissions</h2>
          <ol className="mt-2 list-decimal space-y-2 pl-5">
            <li><strong className="text-navy">Processing for the comparison (required).</strong> In the live study your written explanation is sent to an AI provider ({e.AI_PROVIDER === "openai" ? "OpenAI" : "none in demo mode"}) so it can be compared with the AI explanation. Without this the comparison can’t run.</li>
            <li><strong className="text-navy">Research use (optional).</strong> If you allow it, de-identified results from your first attempts can be included in study analysis. You can practise without it and change it any time on My activity.</li>
          </ol>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-navy">What is published</h2>
          <p className="mt-2">Only reviewed totals per task domain, with small groups (fewer than {e.MIN_PUBLISHED_CELL}) hidden. Raw explanations are never published by default. Demo-mode attempts are never counted.</p>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-navy">Your controls</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li><strong className="text-navy">Withdraw</strong> — stops research use; your attempts are removed from unpublished results and exports. Already-published totals may not be retractable.</li>
            <li><strong className="text-navy">Delete</strong> — permanently deletes all records linked to your guest ID and ends your session.</li>
          </ul>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-navy">How long we keep it</h2>
          <p className="mt-2">
            Proposed retention: practice text is deleted after {e.RETENTION_PRACTICE_DAYS} days; text from consented research attempts after {e.RETENTION_RESEARCH_DAYS} days. De-identified
            numbers (correct/incorrect, counts) may be kept for the study report. Database backups expire on the hosting provider’s schedule, so deleted data can persist in backups
            until they roll over. These periods will be finalised before recruitment.
          </p>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-navy">Who can take part in research</h2>
          <p className="mt-2">The research pilot is for adult volunteers. Participation by students under 18 needs appropriate school and parental consent arrangements, which are not in place yet. Anyone can practise with research use switched off.</p>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-navy">What comparisons mean</h2>
          <p className="mt-2">Results describe what was written in each explanation. “Not stated” means no sentence about something was found — not that you didn’t think of it. There is no intelligence score.</p>
        </section>
      </div>
    </div>
  );
}
