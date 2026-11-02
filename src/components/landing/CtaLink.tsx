"use client";

import type { ReactNode } from "react";
import { buttonVariants } from "@/components/shadcn/button";
import { track } from "@/lib/track";
import { cn } from "@/lib/utils";
import { useWaitlist } from "./WaitlistProvider";

type Variants = NonNullable<Parameters<typeof buttonVariants>[0]>;

/** "Start now" button: opens the waitlist dialog (no signup/backend yet).
 *  Styled with the shadcn button variants. */
export function CtaLink({
  variant = "cta",
  size = "cta",
  className,
  onNavigate,
  children,
}: {
  variant?: Variants["variant"];
  size?: Variants["size"];
  className?: string;
  onNavigate?: () => void;
  children: ReactNode;
}) {
  const { open } = useWaitlist();
  return (
    <button
      type="button"
      data-slot="button"
      className={cn(buttonVariants({ variant, size }), className)}
      onClick={() => {
        track("hero_cta_clicked");
        onNavigate?.();
        open();
      }}
    >
      {children}
    </button>
  );
}
