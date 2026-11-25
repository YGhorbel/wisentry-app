"use client";

import { CircleAlertIcon } from "lucide-react";
import { Button } from "@/components/shadcn/button";

/** Studio error boundary. Renders inside the Studio shell. Never prints the error text: it can carry user data. */
export default function StudioError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="mx-auto flex w-full min-w-0 max-w-2xl flex-col gap-4 p-4 sm:p-6">
      <h1 className="text-3xl sm:text-4xl">Something went wrong</h1>
      <div
        role="alert"
        className="flex min-w-0 max-w-full flex-col gap-3 rounded-xl border border-[#d9e6fa] bg-[#f8fbff] p-4 text-sm text-[#1b2540]"
      >
        <div className="flex items-start gap-2">
          <CircleAlertIcon aria-hidden className="mt-0.5 size-5 shrink-0 text-[#4a5878]" />
          <p className="min-w-0 break-words font-medium">This page could not load. Your work is safe.</p>
        </div>
        <div>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => retry()}>
            Try again
          </Button>
        </div>
      </div>
    </div>
  );
}
