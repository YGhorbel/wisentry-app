import { PAGE_KIND_LABELS, type CompetitorChangesData } from "@/lib/studio/competitor-changes";

/** "rival.example.com/pricing" for the link text; the href stays the full source URL. */
function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return url;
  }
}

/**
 * "What did competitors change?" (#177 item 3): one row per change on a watched competitor page, with its kind, day, a short summary,
 * the source link and exactly one drafted reply. The draft is only shown: there is no send, post or email action here.
 */
export function CompetitorChangesList({ data }: { data: CompetitorChangesData }) {
  if (data.items.length === 0) return <p className="text-sm text-(--app-text-muted)">No competitor page changed in this window.</p>;
  return (
    <ul aria-label="Competitor changes" className="flex flex-col gap-3">
      {data.items.map((c) => (
        <li key={c.id} className="flex min-w-0 flex-col gap-1 border-t border-(--app-divider) pt-3 text-sm first:border-t-0 first:pt-0">
          <p className="flex flex-wrap items-center gap-2">
            <span className="break-words font-medium">{c.competitor}</span>
            <span className="text-(--app-text-muted)">{PAGE_KIND_LABELS[c.kind]}</span>
            <time dateTime={c.when} className="font-mono text-xs text-(--app-text-muted)">{c.when}</time>
          </p>
          <p className="break-words">{c.summary}</p>
          <a href={c.sourceUrl} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-xs text-(--app-link) underline">
            {shortUrl(c.page)}
          </a>
          <div className="mt-1 rounded-md bg-(--app-sidebar) p-2">
            <p className="text-xs font-semibold text-(--app-heading)">Draft reply, not sent</p>
            <p className="break-words">{c.draft.text}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
