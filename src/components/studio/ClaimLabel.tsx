import { CheckIcon, CircleDashedIcon, EyeIcon, FlaskConicalIcon, ScanSearchIcon, XIcon, type LucideIcon } from "lucide-react";
import {
  EVIDENCE_LABEL,
  EVIDENCE_MEANING,
  EVIDENCE_TYPES,
  VERDICT_LABEL,
  VERDICT_MEANING,
  VERDICTS,
  type EvidenceType,
  type Verdict,
} from "@/lib/studio/claim-labels";

/**
 * P5 claim labels (#182). A visible word, an icon and a border style for each value, so a label never relies on colour.
 * Evidence type: Observed (solid azure), Inferred (solid violet), Hypothesis (dashed amber), per the design brief's Studio rules.
 * Verdict: the AI claims check's Supported, Contradicted or Unverified. Screen readers hear which axis each label is.
 */
const PILL = "inline-flex shrink-0 items-center gap-1 rounded-full border bg-white px-2 py-0.5 text-xs font-medium";

const EVIDENCE_STYLE: Record<EvidenceType, string> = {
  observed: "border-solid border-(--app-primary) text-(--app-heading)",
  inferred: "border-solid border-(--app-chart-2) text-(--app-text)",
  hypothesis: "border-dashed border-(--app-warning) text-(--app-text)",
};
const EVIDENCE_ICON: Record<EvidenceType, LucideIcon> = { observed: EyeIcon, inferred: ScanSearchIcon, hypothesis: FlaskConicalIcon };

const VERDICT_STYLE: Record<Verdict, string> = {
  supported: "border-solid border-(--app-divider) bg-(--app-sidebar) text-(--app-heading)",
  contradicted: "border-solid border-(--app-danger) text-(--app-danger)",
  unverified: "border-solid border-(--app-divider) text-(--app-text-muted)",
};
const VERDICT_ICON: Record<Verdict, LucideIcon> = { supported: CheckIcon, contradicted: XIcon, unverified: CircleDashedIcon };

export function EvidenceTypeLabel({ type }: { type: EvidenceType }) {
  const Icon = EVIDENCE_ICON[type];
  return (
    <span data-evidence={type} title={EVIDENCE_MEANING[type]} className={`${PILL} ${EVIDENCE_STYLE[type]}`}>
      <Icon aria-hidden className="size-3 shrink-0" />
      <span className="sr-only">Evidence: </span>
      <span>{EVIDENCE_LABEL[type]}</span>
    </span>
  );
}

export function VerdictLabel({ verdict }: { verdict: Verdict }) {
  const Icon = VERDICT_ICON[verdict];
  return (
    <span data-verdict={verdict} title={VERDICT_MEANING[verdict]} className={`${PILL} ${VERDICT_STYLE[verdict]}`}>
      <Icon aria-hidden className="size-3 shrink-0" />
      <span className="sr-only">Verdict: </span>
      <span>{VERDICT_LABEL[verdict]}</span>
    </span>
  );
}

/** One line under a view's first labelled claim; opens to the meaning of each label. `verdicts` adds the claims check's three. */
export function ClaimLabelLegend({ verdicts = false }: { verdicts?: boolean }) {
  const row = "flex flex-wrap items-center gap-2";
  return (
    <details className="text-sm text-(--app-text-muted)">
      <summary className="cursor-pointer underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--app-focus)">
        What these labels mean
      </summary>
      <ul className="m-0 mt-2 flex list-none flex-col gap-1.5 p-0">
        {EVIDENCE_TYPES.map((t) => (
          <li key={t} className={row}>
            <EvidenceTypeLabel type={t} /> <span>{EVIDENCE_MEANING[t]}</span>
          </li>
        ))}
        {verdicts
          ? VERDICTS.map((v) => (
              <li key={v} className={row}>
                <VerdictLabel verdict={v} /> <span>{VERDICT_MEANING[v]}</span>
              </li>
            ))
          : null}
      </ul>
    </details>
  );
}
