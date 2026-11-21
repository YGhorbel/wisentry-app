"use client";

import { CircleAlertIcon } from "lucide-react";
import { Button } from "@/components/shadcn/button";

/** Segment error boundary. Never prints the error text: it can carry user data. */
export default function DashboardError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="p-4 sm:p-6">
      <div
        role="alert"
        className="flex min-w-0 max-w-full flex-col gap-3 rounded-xl border border-[#d9e6fa] bg-[#f8fbff] p-4 text-sm text-[#1b2540]"
      >
        <div className="flex items-start gap-2">
          <CircleAlertIcon aria-hidden className="mt-0.5 size-5 shrink-0 text-[#4a5878]" />
          <p className="min-w-0 break-words font-medium">The board could not load. Your data is safe.</p>
        </div>
        <div>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => retry()}>
            Retry
          </Button>
        </div>
      </div>
    </div>
  );
}
