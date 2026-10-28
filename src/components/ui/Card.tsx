import type { ReactNode } from "react";

type Tone = "azure" | "night" | "mist" | "white";

export function Card({
  tone,
  children,
}: {
  tone: Tone;
  children: ReactNode;
}) {
  return <article className={`block b-${tone}`}>{children}</article>;
}
