"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { COPY } from "@/components/onboarding/copy";
import { ONBOARDING_STEPS, stepState, type OnboardingStep } from "@/components/onboarding/StepBar";
import { FirstRunViewSchema, type FirstRunView } from "@/lib/first-run-view";

type Props = {
  /** Tests pass a fake; the app uses the global fetch. */
  fetchFn?: typeof fetch;
};

/**
 * The step a saved first-run view puts the founder on. The view cannot tell "describe" from "confirm" (both are an unsaved
 * Brief with no code), so an unsaved Brief reads as step 1; onboarding itself shows the finer state.
 */
export function setupStepOf(view: FirstRunView): OnboardingStep {
  const finalized = view.status !== "not_started" || view.code !== undefined;
  return stepState({ consentPending: false, finalized, essentialsDone: false, hasReply: false, runView: view }).current;
}

/**
 * "Finish setup (step n of 4)" (issue #246 B10, skip and resume): a slim line under the app header until the first run is done.
 * It reads only the existing GET /api/projects/first-run and re-reads on each navigation. Any refusal (signed out, no agents
 * server, no project), an unexpected body or a network error hides it: the banner never blocks or explains failures.
 */
export function FinishSetupBanner({ fetchFn }: Props) {
  const pathname = usePathname();
  const [step, setStep] = useState<OnboardingStep | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await (fetchFn ?? fetch)("/api/projects/first-run", { method: "GET", cache: "no-store" });
        if (!res.ok) return live && setStep(null);
        const parsed = FirstRunViewSchema.safeParse(await res.json().catch(() => null));
        if (!live) return;
        setStep(parsed.success && parsed.data.status !== "done" ? setupStepOf(parsed.data) : null);
      } catch {
        if (live) setStep(null);
      }
    })();
    return () => {
      live = false;
    };
  }, [fetchFn, pathname]);

  if (!step) return null;
  const n = ONBOARDING_STEPS.indexOf(step) + 1;
  return (
    <section
      aria-label="Finish setup"
      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-(--app-divider) bg-(--app-sidebar) px-4 py-2 text-(length:--app-font-dense) sm:px-6"
    >
      <Link href="/onboarding" className="text-link inline-flex min-h-11 items-center font-medium underline md:min-h-0">
        Finish setup (step {n} of {ONBOARDING_STEPS.length})
      </Link>
      <span className="text-(--app-text-muted)">Next: {COPY.steps[step]}</span>
    </section>
  );
}
