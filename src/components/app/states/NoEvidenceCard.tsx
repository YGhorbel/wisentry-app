import { SearchXIcon } from "lucide-react";
import { Button } from "@/components/shadcn/button";
import { EmptyState } from "./EmptyState";

type Props = {
  title?: string;
  /** What is missing and what would fix it. */
  hint?: string;
  onSearchMore?: () => void;
  onSaveScheduled?: () => void;
};

/** First-class "No evidence" state. Says what is missing; never fills the gap with a guess. */
export function NoEvidenceCard({
  title = "I could not find verified evidence for this",
  hint,
  onSearchMore,
  onSaveScheduled,
}: Props) {
  return (
    <EmptyState title={title} hint={hint} icon={<SearchXIcon aria-hidden />} className="mt-2">
      {onSearchMore || onSaveScheduled ? (
        <div className="flex flex-wrap gap-2">
          {onSearchMore ? (
            <Button type="button" variant="outline" className="min-h-11" onClick={onSearchMore}>
              Search more sources
            </Button>
          ) : null}
          {onSaveScheduled ? (
            <Button type="button" variant="outline" className="min-h-11" onClick={onSaveScheduled}>
              Save as scheduled question
            </Button>
          ) : null}
        </div>
      ) : null}
    </EmptyState>
  );
}
