import type { ReactNode } from "react";
export type EvidenceKind = "o" | "i" | "h";

const EVIDENCE_LABEL: Record<EvidenceKind, string> = {
  o: "Observed signal",
  i: "AI interpretation",
  h: "Hypothesis",
};

const ICONS: Record<EvidenceKind, ReactNode> = {
  o: <circle cx="12" cy="12" r="9" fill="currentColor" />,
  i: <path d="M12 3l9 9-9 9-9-9z" />,
  h: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01" />
    </>
  ),
};

/** Observed signal / AI interpretation / Hypothesis: shape + text + border style, never colour alone. */
export function EvidenceLabel({ kind }: { kind: EvidenceKind }) {
  return (
    <span className={`lp-lbl lp-lbl-${kind}`}>
      <svg
        className="od-icon"
        viewBox="0 0 24 24"
        fill={kind === "o" ? "currentColor" : "none"}
        stroke={kind === "o" ? "none" : "currentColor"}
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {ICONS[kind]}
      </svg>
      {EVIDENCE_LABEL[kind]}
    </span>
  );
}
