import { logFailure } from "../brief/log";
import { newSourceId } from "../ledger/schema";
import { isViral, matchesNegative, simhash64 } from "./dedup";
import { gate, postedAt } from "./freshness";
import { detectLanguage, normalisePostText } from "./normalise";
import { canonicalUrl, externalIdOf, newPostId, sha256, type Post } from "./post";
import { SELF_PROMO_NEGATIVES } from "./query";
import { SourceError, type FetchedPage, type SearchHit, type SearchQuery, type SourceAdapter } from "./sources/types";
import { DAY_MS, DEFAULT_MAX_AGE_DAYS, bump, holdLease, type ListenerDeps, type RunState } from "./state";

/** Search -> pre-fetch filters (negatives, freshness, known threads) -> fetch -> post-fetch checks -> normalise -> dedup -> ledger source + post row. */

export const hourBucket = (d: Date): string => d.toISOString().slice(0, 13);
/** The same key for the same project, queries, window length and hour: a duplicate scheduled fire collapses to one run. */
export const runKeyOf = (projectId: string, queryHashes: string[], maxAgeDays: number, now: Date): string =>
  sha256(`${projectId}\0${[...queryHashes].sort().join(",")}\0${maxAgeDays}d\0${hourBucket(now)}`);
/** Also the idempotency key a paid adapter will send (5c), so a duplicated fire is not billed twice. */
export const jobKeyOf = (source: string, queryHash: string, maxAgeDays: number, now: Date, page: number): string =>
  sha256(`${source}\0${queryHash}\0${maxAgeDays}d\0${hourBucket(now)}\0${page}`);

const subreddit = (url: string): string | undefined => { const m = /\/r\/([^/]+)\//i.exec(url); return m ? `r/${m[1].toLowerCase()}` : undefined; };
const sleepFree = (): Promise<void> => Promise.resolve();

async function fetchWithRetry(a: SourceAdapter, url: string, spend: () => boolean, signal?: AbortSignal): Promise<FetchedPage> {
  try {
    return await a.fetch(url, { signal });
  } catch (e) {
    if (e instanceof SourceError && e.kind === "transient" && spend()) { await sleepFree(); return a.fetch(url, { signal }); } // the retry is a call too: charged and capped
    throw e;
  }
}

/** auth and payment end the whole run; the caller stops looping when `st.stop` is set. */
function stopOnFatal(st: RunState, e: unknown): boolean {
  if (e instanceof SourceError && (e.kind === "auth" || e.kind === "payment")) {
    st.stop = e.kind === "auth" ? "source_auth" : "source_payment";
    bump(st, st.stop);
    return true;
  }
  return false;
}

async function handleHit(deps: ListenerDeps, st: RunState, a: SourceAdapter, q: SearchQuery, hit: SearchHit, ageDays: number): Promise<"new" | "fetched" | "skip"> {
  const { store, ledger } = deps;
  const url = canonicalUrl(hit.url);
  const externalId = externalIdOf(a.id, url);
  const rule = matchesNegative(`${hit.title} ${hit.snippet}`, st.negatives, SELF_PROMO_NEGATIVES);
  if (rule) { bump(st, rule === "self_promotion" ? "selfPromotion" : "negativeKeyword"); return "skip"; }

  let age = postedAt({ sourceDate: hit.postedAt, url });
  if (gate(age.at, st.now, ageDays) === "stale") { bump(st, "staleBeforeFetch"); return "skip"; }
  if ((await store.knownExternal(st.projectId, a.id, [externalId])).has(externalId)) { bump(st, "duplicates"); return "skip"; }

  bump(st, "pagesTotal");
  if (!st.budget.quote("page", {}) || (a.paid && !st.budget.quote("paid", {}))) { st.stop = "budget"; return "skip"; }
  let page: FetchedPage;
  const charge = (): boolean => { if (!st.budget.quote("page", {}) || (a.paid && !st.budget.quote("paid", {}))) { st.stop = "budget"; return false; } st.budget.spend(a.paid ? "paid" : "page", {}); return true; };
  try {
    st.budget.spend(a.paid ? "paid" : "page", {}); // spent when the call is made, so failed and billed-but-failed calls still count
    page = await fetchWithRetry(a, url, charge);
  } catch (e) {
    if (stopOnFatal(st, e)) return "skip";
    if (e instanceof SourceError && e.kind === "blocked") bump(st, "blocked");
    else if (e instanceof SourceError && e.kind === "not_found") bump(st, "notFound");
    else { logFailure("listener.fetch", e); bump(st, "fetchFailed"); }
    return "skip";
  }
  bump(st, "pagesRead");

  const fromText = postedAt({ pageText: page.text, fetchedAt: new Date(page.fetchedAt), url });
  if (fromText.basis === "page_text") age = fromText;
  const verdict = gate(age.at, st.now, ageDays);
  if (verdict === "stale") { bump(st, "staleAfterFetch"); return "fetched"; }
  if (verdict === "unknown") bump(st, "ageUnknown");

  const title = normalisePostText(page.title || hit.title, 300);
  const body = normalisePostText(page.text);
  const text = `${title}\n${body}`;
  const late = matchesNegative(text, st.negatives, SELF_PROMO_NEGATIVES);
  if (late) { bump(st, late === "self_promotion" ? "selfPromotion" : "negativeKeyword"); return "fetched"; }

  const textHash = sha256(text), nearHash = simhash64(text), urlHash = sha256(url);
  if (await store.findNear(st.projectId, urlHash, nearHash)) { bump(st, "nearDuplicates"); return "fetched"; }

  const language = detectLanguage(text);
  const src = await ledger.addSource({
    id: newSourceId(), projectId: st.projectId, url, sourceType: "post", fetchedAt: new Date(page.fetchedAt).toISOString(),
    publishedAt: age.at?.toISOString(), language, text, textHash, threadKey: url,
  });
  const post: Post = {
    id: newPostId(), projectId: st.projectId, source: a.id, externalId, url, urlHash, textHash, nearHash, kind: q.intent === "pain" ? "pain" : "mention",
    community: hit.community ?? subreddit(url), engagement: page.engagement ?? hit.engagement, title, language, threadType: "thread",
    postedAt: age.at?.toISOString(), ageBasis: age.basis, firstSeenAt: st.now.toISOString(), ledgerSourceId: src.id,
  };
  const { inserted } = await store.insertPosts([post]);
  if (inserted.length === 0) { bump(st, "duplicates"); return "fetched"; }
  bump(st, "newPosts");
  if (isViral({ engagement: post.engagement, communitiesSeen: 1 })) bump(st, "viral");
  return "new";
}

export async function collect(deps: ListenerDeps, st: RunState): Promise<void> {
  const maxAge = deps.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS;
  const ageDays = Math.max(1, Math.min(maxAge, (st.now.getTime() - st.windowFrom.getTime()) / DAY_MS));
  const maxPages = deps.maxSearchPages ?? 3;
  for (const a of deps.adapters) {
    for (const q of st.queries) {
      for (let page = 0; page < maxPages && !st.stop; page++) {
        const jobKey = jobKeyOf(a.id, q.hash, maxAge, st.now, page);
        if (await deps.store.jobDone(st.projectId, jobKey)) continue; // resumed run: this page is finished
        if (!st.budget.quote("page", {}) || (a.paid && !st.budget.quote("paid", {}))) { st.stop = "budget"; break; }
        if (!(await holdLease(deps, st))) return;
        let res;
        try {
          st.budget.spend(a.paid ? "paid" : "page", {}); // charged when made, even if it fails
          res = await a.search(q, page, {});
        } catch (e) {
          if (stopOnFatal(st, e)) break;
          logFailure("listener.search", e);
          bump(st, "queryFailed");
          await deps.store.recordJob({ projectId: st.projectId, runId: st.runId, jobKey, queryHash: q.hash, source: a.id, page, status: "failed", newRows: 0, fetched: 0 });
          break; // one failing query never kills the run
        }
        if (page === 0) bump(st, "queries");
        let newRows = 0, fetched = 0;
        for (const hit of res.hits) {
          if (st.stop) break;
          bump(st, "hits");
          const before = st.counts.pagesRead ?? 0;
          let r: Awaited<ReturnType<typeof handleHit>> = "skip";
          try {
            r = await handleHit(deps, st, a, q, hit, ageDays);
          } catch (e) {
            logFailure("listener.hit", e); // one hostile or broken page must not crash the run or loop it forever
            bump(st, "hitFailed");
          }
          if ((st.counts.pagesRead ?? 0) > before) fetched++;
          if (r === "new") newRows++;
        }
        if (st.stop) break; // a partial page is not recorded as done, so a resumed run repeats it (known threads are skipped)
        await deps.store.recordJob({ projectId: st.projectId, runId: st.runId, jobKey, queryHash: q.hash, source: a.id, page, status: "done", newRows, fetched });
        if (!res.hasMore) break;
      }
      if (st.stop) return;
    }
  }
}
