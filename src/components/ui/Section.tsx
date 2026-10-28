import type { ReactNode } from "react";

type Tone = "white" | "mist" | "dark" | "azure";

const TONE: Record<Tone, string> = {
  white: "bg-white",
  mist: "bg-mist",
  dark: "dark",
  azure: "on-azure",
};

export function Section({
  tone = "white",
  id,
  titleId,
  className = "",
  children,
}: {
  tone?: Tone;
  id?: string;
  titleId: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={titleId}
      className={`section ${TONE[tone]} ${className}`.trim()}
    >
      <div className="container">{children}</div>
    </section>
  );
}

export function SectionHead({
  eyebrow,
  titleId,
  title,
  children,
}: {
  eyebrow: string;
  titleId: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="sec-head">
      <p className="eyebrow">{eyebrow}</p>
      <h2 id={titleId}>{title}</h2>
      {children}
    </div>
  );
}
