import type pg from "pg";
import { scanForInjection } from "../brief/injection";
import { logFailure } from "../brief/log";
import { admitEvidence } from "../ledger/admit";
import { newSourceId } from "../ledger/schema";
import type { LedgerStore } from "../ledger/store";
import { detectLanguage } from "../listener/normalise";
import { randomSuffix, sha256 } from "../listener/post";
import type { Candidate } from "../monitor/run";
import { findCandidates } from "../visibility/judge/prepass";
import type { Entity } from "../visibility/types";
import { feedRefusal, type FeedEntry } from "./manifest";
import { classifyEvent, extractFundingDetails, parseFeed, type EventKind } from "./parse";

/**
 * Step J-f: market events. A cleared feed is read, each item that names a tracked competitor is admitted to the ledger (one path, `admitEvidence`,
 * with the injection scan on) and recorded once in `app.market_events`. An item that names nobody we track is dropped without being stored.
 * The monitor turns a new event into a `competitor_event` alert. Logs and counts carry ids and numbers only.
 */
export const newEventId = (): string => `evt_${randomSuffix()}`;
export type MarketEvent = { id: string; projectId: string; kind: EventKind; entityId: string; evidenceId: string; sourceId: string; day: string; urlHash: string; feedId: string; amount?: string; round?: string };
export const MAX_ITEMS_PER_FEED = 50;
const WINDOW_DAYS = 14;

export interface EventStore {
  /** Stores an event. The same (project, url hash) is stored once (created = false). */
  add(e: MarketEvent & { now: Date }): Promise<{ created: boolean }>;
  hasUrl(projectId: string, urlHash: string): Promise<boolean>;
  /** Events of the last `days` days, newest first. */
  recent(projectId: string, sinceDay: string): Promise<MarketEvent[]>;
}

export function memoryEventStore(): EventStore {
  const rows: MarketEvent[] = [];
  return {
    async add(e) {
      if (rows.some((x) => x.projectId === e.projectId && x.urlHash === e.urlHash)) return { created: false };
      const { now: _n, ...row } = e; rows.push(row); return { created: true };
    },
    async hasUrl(p, h) { return rows.some((x) => x.projectId === p && x.urlHash === h); },
    async recent(p, since) { return rows.filter((x) => x.projectId === p && x.day >= since).sort((a, b) => (a.day === b.day ? (a.id < b.id ? 1 : -1) : a.day < b.day ? 1 : -1)).map((x) => ({ ...x })); },
  };
}

export function pgEventStore(pool: pg.Pool): EventStore {
  const toEvent = (x: any): MarketEvent => ({ id: x.id, projectId: x.project_id, kind: x.kind, entityId: x.entity_id, evidenceId: x.evidence_id, sourceId: x.source_id, day: x.day, urlHash: x.url_hash, feedId: x.feed_id, ...(x.amount ? { amount: x.amount } : {}), ...(x.round ? { round: x.round } : {}) });
  return {
    async add(e) {
      const r = await pool.query(
        "INSERT INTO app.market_events (id, project_id, kind, entity_id, evidence_id, source_id, day, url_hash, feed_id, amount, round, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (project_id, url_hash) DO NOTHING RETURNING id",
        [e.id, e.projectId, e.kind, e.entityId, e.evidenceId, e.sourceId, e.day, e.urlHash, e.feedId, e.amount ?? null, e.round ?? null, e.now],
      );
      return { created: !!r.rows[0] };
    },
    async hasUrl(p, h) { return ((await pool.query("SELECT 1 FROM app.market_events WHERE project_id = $1 AND url_hash = $2", [p, h])).rowCount ?? 0) > 0; },
    async recent(p, since) {
      const r = await pool.query("SELECT id, project_id, kind, entity_id, evidence_id, source_id, to_char(day,'YYYY-MM-DD') AS day, url_hash, feed_id, amount, round FROM app.market_events WHERE project_id = $1 AND day >= $2 ORDER BY day DESC, id DESC", [p, since]);
      return r.rows.map(toEvent);
    },
  };
}

export type IngestDeps = {
  ledger: Pick<LedgerStore, "addSource" | "addEvidence" | "getSources">;
  events: EventStore;
  feeds: FeedEntry[];
  /** The text of a feed address. Replay in tests; in production the safe fetcher (`liveFeedText`). Throws on a failed read. */
  getText(url: string): Promise<string>;
  /** Tracked entities of the project; only enabled competitors can be named by an event. */
  entities(projectId: string): Promise<Pick<Entity, "id" | "kind" | "name" | "aliases" | "domains" | "enabled">[]>;
  clock(): Date;
};
export type IngestResult = { counts: Record<string, number>; created: string[] };
const bump = (c: Record<string, number>, k: string, n = 1) => { c[k] = (c[k] ?? 0) + n; };
const urlKey = (u: string): string => { const x = new URL(u); x.hash = ""; x.search = ""; return x.toString().toLowerCase(); };

export async function ingestFeeds(deps: IngestDeps, projectId: string): Promise<IngestResult> {
  const counts: Record<string, number> = {};
  const created: string[] = [];
  const now = deps.clock();
  const competitors = (await deps.entities(projectId)).filter((e) => e.kind === "competitor" && e.enabled !== false);
  for (const feed of deps.feeds) {
    const refusal = feedRefusal(feed);
    if (refusal) { bump(counts, refusal); continue; }
    if (competitors.length === 0) { bump(counts, "no_competitors"); continue; }
    let xml: string;
    try { xml = await deps.getText(feed.url); } catch (e) { logFailure("feeds.read", e); bump(counts, "feed_unreadable"); continue; }
    const items = parseFeed(xml).slice(0, MAX_ITEMS_PER_FEED);
    if (items.length === 0) { bump(counts, "feed_unreadable"); continue; }
    for (const it of items) {
      if (!it.url) { bump(counts, "no_url"); continue; }
      if (scanForInjection(`${it.title}\n${it.text}`).length > 0) { bump(counts, "injection_blocked"); continue; }
      const hits = findCandidates(it.text, competitors);
      if (hits.length === 0) { bump(counts, "no_candidate"); continue; }
      const urlHash = sha256(urlKey(it.url));
      if (await deps.events.hasUrl(projectId, urlHash)) { bump(counts, "already_present"); continue; }
      const first = hits.sort((a, b) => a.firstOffset - b.firstOffset)[0]!;
      const admitted = await admitEvidence(deps.ledger as LedgerStore, {
        projectId, scanInjection: true, tolerant: true, onError: (stage, e) => logFailure(`feeds.admit.${stage}`, e),
        source: { id: newSourceId(), projectId, url: it.url, sourceType: "page", fetchedAt: now.toISOString(), ...(it.publishedDay ? { publishedAt: `${it.publishedDay}T00:00:00.000Z` } : {}), language: detectLanguage(it.text), text: it.text, textHash: sha256(it.text), threadKey: urlKey(it.url).slice(0, 300) },
        quotes: [{ quote: it.text.length > 600 ? it.text.slice(0, 600).trimEnd() : it.text, kind: "observed", confidence: 0.6, ...(it.publishedDay ? { publishedAt: `${it.publishedDay}T00:00:00.000Z` } : {}) }],
      });
      for (const [k, n] of Object.entries(admitted.skipped)) bump(counts, k, n);
      const ev = admitted.evidence[0]?.record;
      if (!ev || !admitted.sourceId) continue;
      const kind = classifyEvent(it.text);
      const fund = kind === "funding" ? extractFundingDetails(it.text) : undefined;
      const id = newEventId();
      const r = await deps.events.add({ id, projectId, kind, entityId: first.entityId, evidenceId: ev.id, sourceId: admitted.sourceId, day: it.publishedDay ?? now.toISOString().slice(0, 10), urlHash, feedId: feed.id, ...(fund?.amount ? { amount: fund.amount } : {}), ...(fund?.round ? { round: fund.round } : {}), now });
      if (r.created) { bump(counts, `event_${kind}`); created.push(id); }
    }
  }
  return { counts, created };
}

/** The monitor's market-event candidates: events of the last 14 days, each raised once ever. */
export function eventCandidates(events: EventStore): (projectId: string, today: string) => Promise<Candidate[]> {
  return async (projectId, today) => {
    const since = new Date(Date.parse(`${today}T00:00:00Z`) - WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
    return (await events.recent(projectId, since)).map((e) => ({
      rule: "competitor_event" as const, subjectKind: "event" as const, subjectId: e.id, once: true, evidenceIds: [e.evidenceId],
      before: {}, after: { kind: e.kind, entity: e.entityId, ...(e.amount ? { amount: e.amount } : {}), ...(e.round ? { round: e.round } : {}) },
    }));
  };
}
