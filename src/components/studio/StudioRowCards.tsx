import Link from "next/link";
import { Badge } from "@/components/shadcn/badge";
import type { PluginRow, ScheduleRow } from "@/lib/studio";

const card = "flex min-w-0 flex-col gap-2 rounded-xl border border-(--app-divider) bg-white p-4 sm:flex-row sm:items-center sm:justify-between";
const badge = "w-fit border-(--app-divider) bg-(--app-sidebar) text-(--app-heading)";

/** Fixed UTC format so server and client render the same text. */
const when = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

/** Name, description, a "How to connect" link and a text status. Never a key or path: the row type has none. */
export function PluginRowCard({ row }: { row: PluginRow }) {
  return (
    <li className={card}>
      <div className="min-w-0">
        <p className="font-medium text-(--app-text)">{row.name}</p>
        <p className="text-sm text-(--app-text-muted)">{row.description}</p>
        <Link href={`/studio/plugins/${row.id}`} className="inline-flex min-h-11 items-center text-sm text-(--app-link) underline sm:min-h-0">
          How to connect <span className="sr-only">{row.name}</span>
        </Link>
      </div>
      <Badge variant="outline" className={badge}>
        {row.status === "configured" ? "Configured" : "Not configured"}
      </Badge>
    </li>
  );
}

export function ScheduleRowCard({ row }: { row: ScheduleRow }) {
  return (
    <li className={card}>
      <div className="min-w-0">
        <p className="font-medium text-(--app-text)">{row.label}</p>
        <p className="text-sm text-(--app-text-muted)">
          Next run:{" "}
          {row.nextRunAt ? (
            <time dateTime={row.nextRunAt} className="font-mono">
              {when(row.nextRunAt)}
            </time>
          ) : (
            <span>Not scheduled</span>
          )}
        </p>
      </div>
      <Badge variant="outline" className={badge}>
        {row.status === "on" ? "On" : "Off"}
      </Badge>
    </li>
  );
}
