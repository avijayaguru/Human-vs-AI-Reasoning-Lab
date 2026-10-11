"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogTitle } from "@/components/ui/alert-dialog";

async function postJson(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message ?? "Something went wrong. Please try again.");
  return data;
}

export function StartChallenge({ slug, hasSession, noticeVersion }: { slug: string; hasSession: boolean; noticeVersion: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [aiConsent, setAiConsent] = useState(false);
  const [research, setResearch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const aiId = useId();
  const researchId = useId();

  async function start() {
    setBusy(true);
    setError(null);
    try {
      if (!hasSession) await postJson("/api/session", { consent: { ai_processing: true, research_reuse: research } });
      const { attempt_id } = await postJson("/api/attempts", { family_slug: slug });
      router.push(`/attempts/${attempt_id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div>
      <Button size="lg" onClick={() => (hasSession ? start() : setOpen(true))} disabled={busy}>
        {busy ? <Loader2 className="motion-safe:animate-spin" aria-hidden /> : null}
        {busy ? "Starting…" : "Start this challenge"}
        {!busy && <ArrowRight aria-hidden />}
      </Button>
      {error && !open && (
        <p role="alert" className="mt-3 text-sm text-bad">
          {error}
        </p>
      )}

      <AlertDialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <AlertDialogContent aria-describedby="consent-desc">
          <AlertDialogTitle>Start as a guest</AlertDialogTitle>
          <AlertDialogDescription id="consent-desc">
            You’ll get a random guest ID — no name, email, school, or birth date. Please read the{" "}
            <Link href="/privacy" target="_blank" className="font-semibold text-navy underline underline-offset-2">
              data notice
            </Link>{" "}
            ({noticeVersion}).
          </AlertDialogDescription>

          <div className="space-y-4">
            <div className="flex gap-3 rounded-xl border border-line bg-ivory p-4">
              <input
                id={aiId}
                type="checkbox"
                checked={aiConsent}
                onChange={(e) => setAiConsent(e.target.checked)}
                className="mt-1 size-5 shrink-0 accent-[var(--color-human)]"
                aria-describedby={`${aiId}-hint`}
              />
              <div>
                <Label htmlFor={aiId}>Process my responses to create the comparison (required)</Label>
                <p id={`${aiId}-hint`} className="mt-1 text-sm text-navy-soft">
                  In the live study, your written explanation is sent to an AI provider to compare with the AI explanation. Without this, the comparison can’t run.
                </p>
              </div>
            </div>
            <div className="flex items-start justify-between gap-4 rounded-xl border border-line p-4">
              <div>
                <Label htmlFor={researchId}>Also allow research use (optional)</Label>
                <p id={`${researchId}-hint`} className="mt-1 text-sm text-navy-soft">
                  Lets de-identified results count toward the study. Practice works the same either way, and you can change this later.
                </p>
              </div>
              <Switch id={researchId} checked={research} onCheckedChange={setResearch} aria-describedby={`${researchId}-hint`} />
            </div>
            <p className="text-xs text-navy-muted">The research pilot is for adult volunteers (18+). If you’re under 18, please practise with research use switched off.</p>
          </div>

          {error && (
            <p role="alert" className="text-sm text-bad">
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <Button onClick={start} disabled={!aiConsent || busy}>
              {busy && <Loader2 className="motion-safe:animate-spin" aria-hidden />}
              Agree and start
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
