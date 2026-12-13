"use client";

import Link from "next/link";
import { buttonVariants } from "@/components/shadcn/button";
import { cn } from "@/lib/utils";
import { ErrorState } from "./ErrorState";

type Props = {
  /** A plain line. Never the raw error, which may hold user text. */
  message: string;
  retry: () => void;
};

/** The one app error page: h1, a plain line, "Try again" and "Back to Ask". */
export function AppError({ message, retry }: Props) {
  return (
    <div className="flex min-w-0 max-w-xl flex-col gap-4 p-4 sm:p-6">
      <h1 className="text-(length:--app-font-h1) font-semibold text-(--app-heading)">Something went wrong</h1>
      <ErrorState message={message} onRetry={retry} />
      <Link href="/studio" data-slot="button" className={cn(buttonVariants({ variant: "ghost" }), "min-h-11 self-start")}>
        Back to Ask
      </Link>
    </div>
  );
}
