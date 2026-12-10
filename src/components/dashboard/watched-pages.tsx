"use client";

import { CheckCircle2Icon, CircleAlertIcon, CircleHelpIcon, CircleSlashIcon, EllipsisIcon, ExternalLinkIcon } from "lucide-react";
import { useState, type ComponentType } from "react";
import { Button } from "@/components/shadcn/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/shadcn/dropdown-menu";
import { SAMPLE_PAGE_WATCHES } from "@/lib/dashboard/gtm-data";
import {
  SAMPLE_ENTITY_NAMES,
  WATCH_CAP,
  WATCH_CAP_PLACEHOLDER,
  WATCH_STATUS,
  shortDay,
  watchErrorMessage,
  watchPath,
  type WatchWriteResult,
} from "@/lib/dashboard/monitor-view";
import type { PageWatchStatus, PageWatchView, Sourced } from "@/lib/dashboard/source/types";
import { SourcedState } from "./sourced-state";
import { WatchAddDialog, type WatchCompetitor } from "./watch-add-dialog";

/** The two writes, passed in by the page (Server Actions). Without them, or on sample data, the list is read-only. */
export type WatchActions = {
  add(entityId: string, url: string): Promise<WatchWriteResult>;
  remove(id: string): Promise<WatchWriteResult>;
};

const ICON: Record<PageWatchStatus, ComponentType<{ className?: string; "aria-hidden"?: boolean }>> = {
  active: CheckCircle2Icon,
  js_shell: CircleAlertIcon,
  fetch_failed: CircleSlashIcon,
  unknown: CircleHelpIcon,
};

function safeUrl(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

type Props = {
  /** Defaults to the sample watches. */
  value?: Sourced<PageWatchView>;
  /** Competitor names by entity id. Defaults to the sample names. */
  names?: Record<string, string>;
  /** Competitors that can be watched (id and name), for the Add dialog. */
  competitors?: WatchCompetitor[];
  actions?: WatchActions;
};

const SAMPLE_VALUE: Sourced<PageWatchView> = {
  status: "ok", mode: "sample", isSample: true, asOf: "2026-11-17T08:00:00.000Z", data: SAMPLE_PAGE_WATCHES,
};

/** The pages watched for changes. Add and Remove show only on live data with actions; the built-in sample stays read-only. Cards stack at any width, so nothing scrolls sideways. */
export function WatchedPages({ value = SAMPLE_VALUE, names = SAMPLE_ENTITY_NAMES, competitors = [], actions }: Props) {
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const writable = !!actions && value.mode === "live" && value.status !== "error";
  const count = value.status === "ok" ? value.data.watches.length : 0;

  async function remove(id: string) {
    if (!actions || removing) return;
    setRemoving(id);
    setRemoveError(null);
    try {
      const r = await actions.remove(id);
      if (!r.ok) setRemoveError(watchErrorMessage(r));
    } catch {
      setRemoveError(watchErrorMessage({ ok: false, code: "unavailable" }));
    } finally {
      setRemoving(null);
    }
  }

  return (
    <section aria-labelledby="watched-pages-heading" className="min-w-0 max-w-full rounded-xl border border-slate-200 bg-white p-4">
      <h2 id="watched-pages-heading" className="text-base font-semibold">
        Watched pages
      </h2>
      <div className="mt-3">
        {writable && actions ? (
          <div className="mb-3">
            <WatchAddDialog competitors={competitors} count={count} add={actions.add} />
          </div>
        ) : (
          <p className="mb-3 text-sm text-(--app-text-muted)">
            {value.mode === "sample" ? "Sample pages are read-only." : "Adding and removing pages is not available here."}
          </p>
        )}
        {removeError ? <p role="alert" className="mb-3 text-sm text-(--app-text)">{removeError}</p> : null}
        <SourcedState value={value}>
          {(data) => (
            <>
              <p className="text-sm text-(--app-text-muted)">
                {data.watches.length} of {writable ? WATCH_CAP : WATCH_CAP_PLACEHOLDER} pages watched.
              </p>
              <ul className="mt-3 flex flex-col gap-3">
                {data.watches.map((w) => {
                  const st = WATCH_STATUS[w.status];
                  const Icon = ICON[w.status];
                  const href = safeUrl(w.url);
                  const path = watchPath(w.url);
                  return (
                    <li key={w.id} className="relative flex min-w-0 flex-col gap-1 rounded-lg border border-slate-200 p-3 text-sm">
                      {writable ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={<Button type="button" variant="ghost" size="icon" className="absolute top-1 right-1 min-h-11 min-w-11" aria-label={`More actions for ${path}`} disabled={removing === w.id} />}
                          >
                            <EllipsisIcon aria-hidden />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-auto">
                            <DropdownMenuItem variant="destructive" className="min-h-11" onClick={() => remove(w.id)}>
                              Remove
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : null}
                      <span className={writable ? "pr-12 font-medium" : "font-medium"}>{names[w.entityId] ?? "Not matched yet"}</span>
                      {href ? (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={w.url}
                          className="inline-flex min-h-11 min-w-0 items-center gap-1 break-all text-(--app-link) hover:underline"
                        >
                          {path}
                          <ExternalLinkIcon aria-hidden className="size-3 shrink-0" />
                        </a>
                      ) : (
                        <span className="break-all" title={w.url}>{path}</span>
                      )}
                      <span className="flex items-center gap-1.5">
                        <Icon aria-hidden className="size-4 shrink-0 text-(--app-text-muted)" />
                        <span>{st.label}</span>
                      </span>
                      {st.note ? <span className="text-xs text-(--app-text-muted)">{st.note}</span> : null}
                      {w.truncated ? <span className="text-xs text-(--app-text-muted)">Page is long; we read the first part only.</span> : null}
                      <span className="text-xs text-(--app-text-muted)">
                        {w.lastCheckedAt ? `Checked ${shortDay(w.lastCheckedAt)}` : "Not checked yet"}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </SourcedState>
      </div>
    </section>
  );
}
