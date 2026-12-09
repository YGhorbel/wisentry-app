import type { EventStore } from "../feeds/events";
import type { LedgerStore } from "../ledger/store";
import type { Entity } from "../visibility/types";
import { changeTypeOf, draftReply, type ChangeType, type DraftReply } from "./drafts";
import { pageKindOf, PRESETS, type PageKind } from "./presets";
import type { PageWatchStore } from "./store";

/**
 * Competitor change review (#177 item 3). Reads the `page_change` events the daily page watch already wrote and gives one row per
 * change: the page, its kind, the day, a short summary from the stored evidence, and exactly one drafted reply from a fixed template.
 * The draft is derived on read and never stored, sent, posted or emailed. No fetch and no model call happen here, and nothing is logged.
 */
export const REVIEW_DAYS = [7, 14, 30] as const;
export type ReviewDays = (typeof REVIEW_DAYS)[number];
export const REVIEW_MAX_ROWS = 20;
export const SUMMARY_MAX_CHARS = 220;
const QUOTE_MAX_CHARS = 160;

export type CompetitorChange = {
  eventId: string; watchId: string | null; entityId: string; competitor: string;
  page: string; kind: PageKind; day: string; summary: string; changeType: ChangeType; draft: DraftReply;
  /** The fetched page in the ledger, the citation. */ sourceUrl: string;
  /** The evidence behind the summary; empty when it is no longer in the ledger. */ evidenceIds: string[];
};

export type ReviewDeps = {
  events: Pick<EventStore, "recent">;
  ledger: Pick<LedgerStore, "getSources" | "getEvidence">;
  store: Pick<PageWatchStore, "list">;
  entities(projectId: string): Promise<Array<Pick<Entity, "id" | "kind" | "name" | "enabled">>>;
};

const isHttp = (u: string | undefined): u is string => { if (!u) return false; try { const p = new URL(u).protocol; return p === "https:" || p === "http:"; } catch { return false; } };
const label = (kind: PageKind): string => PRESETS.find((p) => p.kind === kind)?.label.toLowerCase() ?? "watched";
const clip = (s: string, n: number): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };

function summarise(kind: PageKind, quote: string | undefined): string {
  const head = `New text on the ${label(kind)} page`;
  return clip(quote ? `${head}: "${clip(quote, QUOTE_MAX_CHARS)}"` : `${head}.`, SUMMARY_MAX_CHARS);
}

/** Newest first, at most `limit` (default and cap REVIEW_MAX_ROWS). A change with no watch and no stored page to point to is dropped. */
export async function competitorReview(deps: ReviewDeps, projectId: string, opts: { now: Date; days: number; limit?: number }): Promise<CompetitorChange[]> {
  const limit = Math.max(0, Math.min(opts.limit ?? REVIEW_MAX_ROWS, REVIEW_MAX_ROWS));
  const since = new Date(opts.now.getTime() - opts.days * 86_400_000).toISOString().slice(0, 10);
  const rivals = new Map((await deps.entities(projectId)).filter((e) => e.kind === "competitor" && e.enabled !== false).map((e) => [e.id, e]));
  const events = (await deps.events.recent(projectId, since)).filter((e) => e.kind === "page_change" && rivals.has(e.entityId));
  if (events.length === 0) return [];
  const watches = new Map((await deps.store.list(projectId)).map((w) => [w.id, w]));
  const picked = events.slice(0, limit * 2); // a few spare in case some have no page to point to
  const [sources, evidence] = await Promise.all([
    deps.ledger.getSources(projectId, [...new Set(picked.map((e) => e.sourceId))]),
    deps.ledger.getEvidence(projectId, [...new Set(picked.map((e) => e.evidenceId))]),
  ]);
  const rows: CompetitorChange[] = [];
  for (const e of picked) {
    if (rows.length >= limit) break;
    const watch = watches.get(e.feedId);
    const sourceUrl = sources.get(e.sourceId)?.url;
    const page = watch?.url ?? (isHttp(sourceUrl) ? sourceUrl : undefined);
    if (!page) continue;
    const kind = pageKindOf(page);
    const ev = evidence.get(e.evidenceId);
    const changeType = changeTypeOf(kind, ev ? [ev.quote] : []);
    rows.push({
      eventId: e.id, watchId: watch?.id ?? null, entityId: e.entityId, competitor: rivals.get(e.entityId)!.name,
      page, kind, day: e.day, summary: summarise(kind, ev?.quote), changeType, draft: draftReply(kind, changeType, rivals.get(e.entityId)!.name),
      sourceUrl: isHttp(sourceUrl) ? sourceUrl : page, evidenceIds: ev ? [ev.id] : [],
    });
  }
  return rows;
}
