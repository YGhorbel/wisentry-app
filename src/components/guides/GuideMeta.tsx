import { Badge } from "@/components/shadcn/badge";
import { formatGuideDate, type GuideMeta as Meta } from "@/lib/guides";

/** Topic badge, read time and date. */
export function GuideMeta({ guide }: { guide: Pick<Meta, "topic" | "readMinutes" | "date"> }) {
  return (
    <p className="gd-meta">
      <Badge variant="secondary" className="gd-topic">{guide.topic}</Badge>
      <span>{guide.readMinutes} min read</span>
      <span aria-hidden="true">·</span>
      <time dateTime={guide.date}>{formatGuideDate(guide.date)}</time>
    </p>
  );
}
