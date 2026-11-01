"use client";

import type { ReactNode } from "react";
import { buttonVariants } from "@/components/shadcn/button";
import { track } from "@/lib/track";
import { cn } from "@/lib/utils";
import { GET_STARTED_HREF } from "./cta";
import { useHomeHref } from "./home-href";

type Variants = NonNullable<Parameters<typeof buttonVariants>[0]>;

/** "Get started" link: jumps to the sources section (no signup/backend yet).
 *  A real anchor styled with the shadcn button variants, so it keeps link semantics. */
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
  const homeHref = useHomeHref();
  return (
    <a
      data-slot="button"
      className={cn(buttonVariants({ variant, size }), className)}
      href={homeHref(GET_STARTED_HREF)}
      onClick={() => {
        track("hero_cta_clicked");
        onNavigate?.();
      }}
    >
      {children}
    </a>
  );
}
