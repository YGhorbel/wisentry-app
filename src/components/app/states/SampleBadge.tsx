import { Badge } from "@/components/shadcn/badge";

/** "Sample data", in text, never colour alone. Never hidden at small widths. */
export function SampleBadge() {
  return (
    <Badge variant="outline" className="border-(--app-sample-border) bg-(--app-surface) text-(--app-sample-text)">
      Sample data
    </Badge>
  );
}
