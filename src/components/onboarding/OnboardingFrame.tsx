"use client";

import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/shadcn/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/shadcn/sheet";
import { cn } from "@/lib/utils";
import { COPY } from "./copy";
import { StepBar, type OnboardingStep } from "./StepBar";

const SKIP =
  "not-focus:sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-(--app-radius-control) focus:border focus:border-(--app-divider) focus:bg-(--app-surface) focus:px-4 focus:py-3 focus:text-(--app-heading)";

type Props = {
  step: { current: OnboardingStep; done: readonly OnboardingStep[] };
  /** The Brief's count, for the phone summary bar. */
  filled: number;
  total: number;
  /** The Brief panel: in the aside from lg, in the bottom sheet below. */
  brief: ReactNode;
  sheetOpen: boolean;
  onSheetOpenChange: (open: boolean) => void;
  /** The chat column under the h1: next-step card, thread, composer. */
  children: ReactNode;
};

/**
 * The onboarding frame (issue #246, section 2.4): a 56px header with the logo, the step bar and "Save and exit", then the
 * chat column (max 720px) with the one h1, and the 360px Brief aside from lg. On phones a summary bar
 * ("Brief: 4 of 6 filled · View") sits above the chat and opens the Brief in the bottom sheet.
 */
export function OnboardingFrame({ step, filled, total, brief, sheetOpen, onSheetOpenChange, children }: Props) {
  return (
    <div className="flex h-dvh min-w-0 flex-col bg-(--app-canvas) text-(--app-text)">
      <a href="#main" className={SKIP}>Skip to content</a>
      <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-(--app-divider) bg-(--app-surface) px-4 py-1.5 lg:h-14 lg:flex-nowrap lg:py-0">
        <Link href="/" className="inline-flex min-h-11 shrink-0 items-center rounded-(--app-radius-control)">
          <Image src="/brand/wisentry-logo-azure.svg" alt="Wisentry home" width={140} height={32} unoptimized priority className="h-7 w-auto lg:h-8" />
        </Link>
        <div className="order-last w-full min-w-0 lg:order-none lg:w-auto lg:flex-1">
          <StepBar current={step.current} done={step.done} />
        </div>
        <Link href="/studio" data-slot="button" className={cn(buttonVariants({ variant: "ghost" }), "ml-auto h-auto min-h-11 shrink-0 px-3 lg:ml-0")}>
          {COPY.saveExit}
        </Link>
      </header>
      <main
        id="main"
        className="mx-auto flex min-h-0 w-full max-w-[75rem] flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,45rem)_22.5rem] lg:grid-rows-[minmax(0,1fr)] lg:justify-center lg:gap-8 lg:px-6 lg:pt-6"
      >
        <div className="shrink-0 border-b border-(--app-divider) bg-(--app-surface) px-4 py-1.5 lg:hidden">
          <Sheet open={sheetOpen} onOpenChange={onSheetOpenChange}>
            <SheetTrigger render={<button type="button" className="flex min-h-11 w-full items-center gap-1.5 rounded-(--app-radius-control) text-left text-(length:--app-font-dense) text-(--app-text)" />}>
              <span className="min-w-0 truncate">{COPY.briefSummary(filled, total)} ·</span>
              <span className="shrink-0 font-medium text-(--app-link) underline underline-offset-2">{COPY.briefView}</span>
            </SheetTrigger>
            <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto p-4">
              <SheetHeader className="p-0">
                <SheetTitle className="sr-only">{COPY.panelTitle}</SheetTitle>
                <SheetDescription className="sr-only">{COPY.panelHint}</SheetDescription>
              </SheetHeader>
              {brief}
            </SheetContent>
          </Sheet>
        </div>
        <section aria-label="Conversation with the Guide" className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-4 pt-4 pb-3 lg:px-0 lg:pt-0">
          <div className="min-w-0">
            <h1 className="m-0 text-(length:--app-font-h1) font-semibold text-(--app-heading)">{COPY.title}</h1>
            <p className="m-0 mt-1 text-(length:--app-font-dense) text-(--app-text-muted)">{COPY.intro}</p>
          </div>
          {children}
        </section>
        <aside aria-label="Your Brief" className="mb-3 hidden min-h-0 min-w-0 overflow-y-auto rounded-(--app-radius-card) border border-(--app-divider) bg-(--app-surface) p-4 lg:block">
          {brief}
        </aside>
      </main>
    </div>
  );
}
