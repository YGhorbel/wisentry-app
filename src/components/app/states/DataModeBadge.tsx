import { RadioIcon } from "lucide-react";
import { Badge } from "@/components/shadcn/badge";
import { SampleBadge } from "./SampleBadge";

type Props = { mode: "sample" } | { mode: "live"; asOf?: string };

export function formatAsOf(asOf: string): string | null {
  const d = new Date(asOf);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** "Sample data" or "Live, updated 10 Nov 2026": the data mode in words, never colour alone. */
export function DataModeBadge(props: Props) {
  if (props.mode === "sample") return <SampleBadge />;
  const date = props.asOf ? formatAsOf(props.asOf) : null;
  return (
    <Badge variant="outline" className="border-(--app-divider) bg-(--app-surface) text-(--app-text-muted)">
      <RadioIcon aria-hidden className="size-3" />
      {date ? `Live, updated ${date}` : "Live"}
    </Badge>
  );
}
