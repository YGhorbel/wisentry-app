import { EvidenceChip } from "@/components/studio/EvidenceChip";
import { SAMPLE_EVIDENCE } from "@/lib/dashboard/monitor-view";

/**
 * What backs a change: the quote chip when a quote is known, else the number of evidence items, else a plain "No quote".
 * Quotes are read through the report's evidence explorer later; today only sample evidence has one.
 */
export function ChangeEvidence({ ids }: { ids: string[] }) {
  if (ids.length === 0) return <span className="text-xs text-(--app-text-muted)">No quote for this one</span>;
  const q = SAMPLE_EVIDENCE[ids[0]];
  if (q) return <EvidenceChip quote={q.quote} source={q.source} date={q.date} />;
  return (
    <span className="text-xs text-(--app-text-muted)">
      {ids.length} evidence {ids.length === 1 ? "item" : "items"}
    </span>
  );
}
