import Image from "next/image";
import { Fragment, type ReactNode } from "react";

type Tone = "light" | "dark";

/** Wisentry wordmark as inline image. tone "light" = light background (azure); "dark" = Night/azure background (white). */
export function Wordmark({ tone, className }: { tone: Tone; className?: string }) {
  const src =
    tone === "dark" ? "/brand/wisentry-wordmark-white.svg" : "/brand/wisentry-wordmark-azure.svg";
  return (
    <Image
      className={className ? `lp-wm ${className}` : "lp-wm"}
      src={src}
      alt="Wisentry"
      width={362}
      height={46}
      unoptimized
    />
  );
}

// Matches the brand name in copy strings so it can be rendered as the wordmark image.
const BRAND = /\b(Wisentry)\b/g;

/** Replace each brand-name occurrence in a string with the wordmark image. */
export function renderWithWordmark(text: string, tone: Tone): ReactNode {
  const parts = text.split(BRAND);
  return parts.map((p, i) =>
    i % 2 === 1 ? <Wordmark key={i} tone={tone} /> : <Fragment key={i}>{p}</Fragment>,
  );
}
