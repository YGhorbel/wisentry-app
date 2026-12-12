import { QuoteIcon } from "lucide-react";

type Props = {
  quote: string;
  source: string;
  /** ISO date (YYYY-MM-DD). Shown as "10 Nov 2026"; an unparseable value is shown as given. */
  date?: string;
  /** Only http(s) URLs become links. */
  href?: string;
};

function formatDate(date: string): string {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function safeHref(href?: string): string | null {
  if (!href) return null;
  try {
    const u = new URL(href);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

const CHIP =
  "inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-(--app-divider) bg-(--app-canvas) px-2.5 py-1 align-middle text-xs text-(--app-text)";

/** Quote chip for a verified claim: the quote, where it came from, and when. Shared by Studio and the dashboard. */
export function EvidenceChip({ quote, source, date, href }: Props) {
  const url = safeHref(href);
  const body = (
    <>
      <QuoteIcon aria-hidden className="size-3 shrink-0 text-(--app-primary)" />
      <span className="min-w-0 truncate">
        <q>{quote}</q>
        <span className="text-(--app-text-muted)">
          {" "}
          {source}
          {date ? `, ${formatDate(date)}` : ""}
        </span>
      </span>
    </>
  );
  if (!url) return <span className={CHIP}>{body}</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`${CHIP} hover:bg-(--app-sidebar) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--app-focus)`}
    >
      {body}
    </a>
  );
}
