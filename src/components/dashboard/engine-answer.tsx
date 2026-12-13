import type { ReactNode } from "react";
import { modelLabel } from "@/lib/dashboard/data";
import { EXTERNAL_LINK, citationHref, safeHref, type CitationLike } from "@/lib/dashboard/safe-link";
import { cn } from "@/lib/utils";

/** Shown next to every engine name on an answer (OpenAI and Anthropic terms condition, H34b). */
export const VIA_API = "via the API";

/**
 * The engine name on an answer, always followed by "via the API". Every render path that shows an
 * engine answer uses this, so none can drop the label. `nameClassName` keeps each card's own name style.
 */
export function EngineLabel({ model, nameClassName }: { model: string; nameClassName?: string }) {
  return (
    <span data-testid="engine-label" className="inline-flex flex-wrap items-center gap-1.5">
      <span className={nameClassName}>{modelLabel(model)}</span>
      <span className="text-xs font-normal text-muted-foreground">{VIA_API}</span>
    </span>
  );
}

/** An `<a>` to an outside page when `href` is http or https; otherwise the same content as plain text. */
export function ExternalLink({ href, className, children }: { href: string | null | undefined; className?: string; children: ReactNode }) {
  const safe = safeHref(href);
  if (!safe) return <span className={className}>{children}</span>;
  return (
    <a href={safe} {...EXTERNAL_LINK} className={className}>
      {children}
    </a>
  );
}

export type AnswerCitation = CitationLike & { title: string };

/** An answer's citations: each one a link to its page (or its domain), or plain text when no safe link exists. */
export function CitationList({ citations, className }: { citations: AnswerCitation[]; className?: string }) {
  if (citations.length === 0) return null;
  return (
    <div className={cn("mt-3 flex flex-wrap gap-2", className)}>
      {citations.map((cite) => {
        const href = citationHref(cite);
        return (
          <ExternalLink
            key={cite.domain + cite.title + (cite.url ?? "")}
            href={href}
            className={cn(
              "max-w-full rounded-md bg-(--app-sidebar) px-2 py-1 text-xs break-words",
              href && "hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
            )}
          >
            {cite.title} · {cite.domain}
          </ExternalLink>
        );
      })}
    </div>
  );
}
