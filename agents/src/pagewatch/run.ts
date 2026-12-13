import type { FetchResult } from "../brief/fetch";
import { cleanHtml } from "../brief/clean";
import { logFailure } from "../brief/log";
import { newEventId, type EventStore } from "../feeds/events";
import { isBannedHost } from "../feeds/manifest";
import type { Leases } from "../lease";
import { admitEvidence } from "../ledger/admit";
import { newSourceId } from "../ledger/schema";
import type { LedgerStore } from "../ledger/store";
import { detectLanguage } from "../listener/normalise";
import { randomSuffix, sha256 } from "../listener/post";
import type { Entity } from "../visibility/types";
import { diffSegments, normaliseText, passesNoiseFloor } from "./diff";
import { newWatchId, type PageWatch, type PageWatchStore, type WatchState } from "./store";

/**
 * Competitor page watch v1. Static `fetchPage` only (no render fetcher), once a day per page, one event per new page text.
 * Logs and counts carry watch ids and numbers only: never page text, a URL, a host or a query.
 */
export const MAX_WATCHES_PER_PROJECT = 5; // Assumption, provisional (founder ok pending).
export const CHECK_EVERY_MS = 23 * 3_600_000;
const LEASE_MS = 10 * 60_000;
const MAX_QUOTES = 3;
const MIN_QUOTE_CHARS = 10;
const MAX_QUOTE_CHARS = 600;

type WatchEntity = Pick<Entity, "id" | "kind" | "name" | "aliases" | "domains" | "enabled">;
export type PageWatchDeps = {
  store: PageWatchStore;
  ledger: Pick<LedgerStore, "addSource" | "addEvidence" | "getSources" | "getEvidence">;
  events: EventStore;
  leases: Leases;
  /** The static safe fetch. Replay in tests. */
  fetchPage(url: string): Promise<FetchResult>;
  entities(projectId: string): Promise<WatchEntity[]>;
  clock(): Date;
  /** Structured log line: a label and ids/counts only. Defaults to one JSON line on stdout. */
  log?(label: string, fields: Record<string, string | number | boolean>): void;
};

export type AddWatchError = "invalid_url" | "https_only" | "query_not_allowed" | "banned_host" | "not_a_competitor" | "host_not_competitor" | "duplicate" | "watch_cap";
export type AddWatchResult = { ok: true; watch: PageWatch } | { ok: false; error: AddWatchError };

const bareHost = (h: string): string => h.toLowerCase().replace(/^www\./, "");
const hostMatches = (host: string, domain: string): boolean => { const d = bareHost(domain); return host === d || host.endsWith(`.${d}`); };
const emit = (deps: PageWatchDeps, label: string, fields: Record<string, string | number | boolean>): void => (deps.log ?? ((l, f) => console.log(JSON.stringify({ evt: l, ...f }))))(label, fields);

/** Adds a watch after the checks: https, no query string, not a banned platform, an enabled competitor, the host is the competitor's domain or a subdomain, no duplicate, under the cap. */
export async function addWatch(deps: PageWatchDeps, projectId: string, input: { entityId: string; url: string }): Promise<AddWatchResult> {
  let u: URL;
  try { u = new URL(input.url); } catch { return { ok: false, error: "invalid_url" }; }
  if (u.username || u.password) return { ok: false, error: "invalid_url" };
  if (u.protocol !== "https:") return { ok: false, error: "https_only" };
  if (u.search) return { ok: false, error: "query_not_allowed" };
  if (isBannedHost(u.toString())) return { ok: false, error: "banned_host" };
  const entity = (await deps.entities(projectId)).find((e) => e.id === input.entityId);
  if (!entity || entity.kind !== "competitor" || entity.enabled === false) return { ok: false, error: "not_a_competitor" };
  const host = bareHost(u.hostname);
  if (!entity.domains.some((d) => hostMatches(host, d))) return { ok: false, error: "host_not_competitor" };
  u.hash = "";
  const url = u.toString();
  if ((await deps.store.list(projectId)).some((w) => w.url === url)) return { ok: false, error: "duplicate" };
  if ((await deps.store.count(projectId)) >= MAX_WATCHES_PER_PROJECT) return { ok: false, error: "watch_cap" };
  const watch: PageWatch = { id: newWatchId(), projectId, entityId: entity.id, url, status: "active" };
  // The count above is a cheap early answer; the store repeats it atomically, so two concurrent adds cannot both take the last slot.
  const r = await deps.store.add({ ...watch, now: deps.clock(), maxPerProject: MAX_WATCHES_PER_PROJECT });
  return r.created ? { ok: true, watch } : { ok: false, error: r.capped ? "watch_cap" : "duplicate" };
}

const urlKey = (u: string): string => { const x = new URL(u); x.hash = ""; x.search = ""; return x.toString().toLowerCase(); };
const bump = (c: Record<string, number>, k: string, n = 1) => { c[k] = (c[k] ?? 0) + n; };

export type PageWatchResult = { counts: Record<string, number>; created: string[] };

/** Checks every due watch of the project once. Never throws for a single bad page. */
export async function runPageWatch(deps: PageWatchDeps, projectId: string): Promise<PageWatchResult> {
  const counts: Record<string, number> = {};
  const created: string[] = [];
  const holder = `run_${randomSuffix()}`;
  const now = deps.clock();
  if (!(await deps.leases.acquire(projectId, "page_watch", holder, LEASE_MS, now))) { bump(counts, "lease_held"); return { counts, created }; }
  try {
    const entities = await deps.entities(projectId);
    for (const w of await deps.store.list(projectId)) {
      if (w.lastCheckedAt && now.getTime() - Date.parse(w.lastCheckedAt) < CHECK_EVERY_MS) { bump(counts, "not_due"); continue; }
      const entity = entities.find((e) => e.id === w.entityId);
      if (!entity || entity.kind !== "competitor" || entity.enabled === false) { bump(counts, "entity_gone"); continue; }
      let outcome: string;
      try { outcome = await checkOne(deps, w, now, created); } catch (e) { logFailure("pagewatch.check", e); outcome = "check_failed"; }
      bump(counts, outcome);
      if (outcome === "changed") bump(counts, "event_page_change");
      emit(deps, "pagewatch.check", { watchId: w.id, outcome });
    }
  } finally {
    await deps.leases.release(projectId, "page_watch", holder).catch((e) => logFailure("pagewatch.release", e));
  }
  emit(deps, "pagewatch.run", { projectId, ...counts });
  return { counts, created };
}

async function checkOne(deps: PageWatchDeps, w: PageWatch, now: Date, created: string[]): Promise<string> {
  const checkedAt = now.toISOString();
  const keep = (status: WatchState["status"]): WatchState => ({ status, lastCheckedAt: checkedAt, ...(w.lastTextHash ? { lastTextHash: w.lastTextHash } : {}), ...(w.lastSourceId ? { lastSourceId: w.lastSourceId } : {}), ...(w.lastTruncated !== undefined ? { lastTruncated: w.lastTruncated } : {}) });
  const res = await deps.fetchPage(w.url);
  if (!res.ok) { await deps.store.setState(w.projectId, w.id, keep("fetch_failed")); return "fetch_failed"; }
  const page = cleanHtml(res.html);
  if (page.jsShell) { await deps.store.setState(w.projectId, w.id, keep("js_shell")); return "js_shell"; }

  const textHash = sha256(normaliseText(page.text));
  const next = (sourceId: string | undefined): WatchState => ({ status: "active", lastCheckedAt: checkedAt, lastTextHash: textHash, ...(sourceId ? { lastSourceId: sourceId } : {}), lastTruncated: page.truncated });
  if (w.lastTextHash === textHash) { await deps.store.setState(w.projectId, w.id, next(w.lastSourceId)); return "unchanged"; }

  const source = (): Parameters<typeof admitEvidence>[1]["source"] => ({
    id: newSourceId(), projectId: w.projectId, url: urlKey(res.finalUrl), sourceType: "page", fetchedAt: checkedAt,
    language: detectLanguage(page.text), text: page.text, textHash, threadKey: urlKey(w.url).slice(0, 300),
  });
  const admit = (quotes: Array<{ quote: string; kind: "observed"; confidence: number }>) => admitEvidence(deps.ledger as LedgerStore, {
    projectId: w.projectId, scanInjection: true, tolerant: true, minQuoteChars: MIN_QUOTE_CHARS, source: source(), quotes,
    onError: (stage, e) => logFailure(`pagewatch.admit.${stage}`, e),
  });

  const old = w.lastTextHash && w.lastSourceId ? (await deps.ledger.getSources(w.projectId, [w.lastSourceId])).get(w.lastSourceId)?.text : undefined;
  if (old === undefined) {
    const a = await admit([]);
    await deps.store.setState(w.projectId, w.id, next(a.sourceId));
    return a.skipped.injection_blocked ? "injection_blocked" : "baseline";
  }
  const diff = diffSegments(old, page.text);
  if (!passesNoiseFloor(diff)) {
    const a = await admit([]);
    await deps.store.setState(w.projectId, w.id, next(a.sourceId));
    return "below_noise_floor";
  }
  if (diff.added.length === 0) { // only text went away: no quote can come from the new page, so no event in v1. Counted to learn how often it happens.
    const a = await admit([]);
    await deps.store.setState(w.projectId, w.id, next(a.sourceId));
    return a.skipped.injection_blocked ? "injection_blocked" : "removed_only";
  }
  const picked = new Set([...diff.added].filter((s) => s.length >= MIN_QUOTE_CHARS).sort((a, b) => b.length - a.length).slice(0, MAX_QUOTES));
  const quotes = diff.added.filter((s) => picked.has(s)).map((s) => ({ quote: s.length > MAX_QUOTE_CHARS ? s.slice(0, MAX_QUOTE_CHARS).trimEnd() : s, kind: "observed" as const, confidence: 0.6 }));
  const a = await admit(quotes);
  await deps.store.setState(w.projectId, w.id, next(a.sourceId));
  if (a.skipped.injection_blocked) return "injection_blocked";
  const ev = a.evidence[0]?.record;
  if (!ev || !a.sourceId) return "no_evidence";
  const eventId = newEventId();
  const r = await deps.events.add({
    id: eventId, projectId: w.projectId, kind: "page_change", entityId: w.entityId, evidenceId: ev.id, sourceId: a.sourceId,
    day: checkedAt.slice(0, 10), urlHash: sha256(urlKey(w.url) + textHash), feedId: w.id, now,
  });
  if (!r.created) return "unchanged";
  created.push(eventId);
  return "changed";
}
