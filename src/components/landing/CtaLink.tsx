"use client";

import type { ReactNode } from "react";
import { track } from "@/lib/track";
import { GET_STARTED_HREF } from "./cta";

/** "Get started" link: jumps to the sources section (no signup/backend yet). */
export function CtaLink({
  className,
  onNavigate,
  children,
}: {
  className: string;
  onNavigate?: () => void;
  children: ReactNode;
}) {
  return (
    <a
      className={className}
      href={GET_STARTED_HREF}
      onClick={() => {
        track("hero_cta_clicked");
        onNavigate?.();
      }}
    >
      {children}
    </a>
  );
}
