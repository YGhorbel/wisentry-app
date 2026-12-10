import { Check } from "lucide-react";
import type { FirstRunView } from "@/lib/first-run-view";
import { cn } from "@/lib/utils";
import { COPY } from "./copy";

export const ONBOARDING_STEPS = ["describe", "confirm", "consent", "run"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

type StepInput = {
  /** The Guide refused a turn until the terms are accepted. */
  consentPending: boolean;
  finalized: boolean;
  essentialsDone: boolean;
  /** The Guide has answered at least once, so the terms were accepted. */
  hasReply: boolean;
  /** The first run's last view, once the Brief is saved. */
  runView: Pick<FirstRunView, "status" | "code"> | null;
};

/**
 * Where the founder is in setup (issue #246, section 2.2): describe, confirm the Brief, accept the terms, then the first run.
 * The terms come up when the Guide asks for them (first turn) or when the first run waits on them; either way that is the current step.
 */
export function stepState({ consentPending, finalized, essentialsDone, hasReply, runView }: StepInput): { current: OnboardingStep; done: OnboardingStep[] } {
  const runNeedsConsent = runView?.code === "consent_required";
  const current: OnboardingStep = consentPending || runNeedsConsent ? "consent" : finalized ? "run" : essentialsDone ? "confirm" : "describe";
  const done: OnboardingStep[] = [];
  if (essentialsDone || finalized) done.push("describe");
  if (finalized) done.push("confirm");
  if ((hasReply || finalized) && !consentPending && !runNeedsConsent) done.push("consent");
  if (runView?.status === "done") done.push("run");
  return { current, done };
}

/**
 * The onboarding step bar: an ordered list with the current step marked `aria-current="step"`, in text, not only dots.
 * On phones only the current step shows ("Step 2 of 4 · Confirm your Brief"); from lg every step shows. Screen readers get all four.
 */
export function StepBar({ current, done }: { current: OnboardingStep; done: readonly OnboardingStep[] }) {
  const total = ONBOARDING_STEPS.length;
  return (
    <nav aria-label={COPY.stepBarLabel} className="min-w-0">
      <ol className="m-0 flex list-none flex-wrap items-center gap-x-5 gap-y-1 p-0 text-(length:--app-font-dense)">
        {ONBOARDING_STEPS.map((step, i) => {
          const isCurrent = step === current;
          const isDone = done.includes(step);
          return (
            <li
              key={step}
              aria-current={isCurrent ? "step" : undefined}
              className={cn("min-w-0 items-center gap-2", isCurrent ? "flex" : "max-lg:sr-only lg:flex")}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "inline-flex size-6 shrink-0 items-center justify-center rounded-full border text-(length:--app-font-caption) font-semibold",
                  isCurrent
                    ? "border-(--app-primary) bg-(--app-primary) text-(--app-primary-foreground)"
                    : isDone
                      ? "border-(--app-link) bg-(--app-surface) text-(--app-link)"
                      : "border-(--app-divider) bg-(--app-surface) text-(--app-text-muted)",
                )}
              >
                {isDone && !isCurrent ? <Check className="size-3.5" /> : i + 1}
              </span>
              <span className={cn("min-w-0", isCurrent ? "font-semibold text-(--app-heading)" : "text-(--app-text-muted)")}>
                <span className={isCurrent ? "lg:sr-only" : "sr-only"}>{COPY.stepOf(i + 1, total)} · </span>
                {COPY.steps[step]}
                {isDone ? <span className="sr-only"> {COPY.stepDone}</span> : null}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
