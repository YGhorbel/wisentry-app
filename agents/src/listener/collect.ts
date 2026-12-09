import { logFailure } from "../brief/log";
import { newSourceId } from "../ledger/schema";
import { linkupEstimate } from "../linkup/prices";
import { isViral, matchesNegative, simhash64 } from "./dedup";
import { gate, postedAt } from "./freshness";
import { detectLanguage, normalisePostText } from "./normalise";
import { canonicalUrl, externalIdOf, newPostId, sha256, type Post } from "./post";
import { SELF_PROMO_NEGATIVES } from "./query";
import { BudgetRefused, SourceError, type CallOpts, type FetchedPage, type SearchHit, type SearchQuery, type SourceAdapter } from "./sources/types";
import { DAY_MS, DEFAULT_MAX_AGE_DAYS, bump, bumpFor, holdLease, type ListenerDeps, type RunState } from "./state";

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

/** A paid adapter's dollars are quoted by its own `pay` hook before every HTTP call (search, fetch, pro retry); the page cap counts calls for all adapters. */
const payHook = (st: RunState, a: SourceAdapter): CallOpts["pay"] =>
  a.paid ? (usd: number, op: string) => { const e = linkupEstimate(usd, op); if (!st.budget.quote("paid", e)) { st.stop = "budget"; return false; } st.budget.spend("paid", e); return true; } : undefined; // tagged: the Linkup day caps count it (#192 Q5)

async function fetchWithRetry(a: SourceAdapter, url: string, spend: () => boolean, opts: CallOpts): Promise<FetchedPage> {
  try {
    return await a.fetch(url, opts);
  } catch (e) {
    if (e instanceof SourceError && e.kind === "transient" && spend()) { await sleepFree(); return a.fetch(url, opts); } // the retry is a call too: charged and capped
    throw e;
  }
}

/** auth and payment end the whole run; the caller stops looping when `st.stop` is set. */
function stopOnFatal(st: RunState, e: unknown): boolean {
  if (e instanceof BudgetRefused) { st.stop = "budget"; return true; } // the pay hook refused: nothing was sent, nothing failed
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
  if (hit.dated || hit.postedAt) bumpFor(st, a.id, "hitDated");
  const seenKey = `${a.id}\0${url}`;
  if (!(st.seen ??= new Set()).has(seenKey)) { st.seen.add(seenKey); bumpFor(st, a.id, "uniqueHits"); }
  const rule = matchesNegative(`${hit.title} ${hit.snippet}`, st.negatives, SELF_PROMO_NEGATIVES);
  if (rule) { bumpFor(st, a.id, rule === "self_promotion" ? "selfPromotion" : "negativeKeyword"); return "skip"; }

  let age = postedAt({ sourceDate: hit.postedAt, url });
  if (gate(age.at, st.now, ageDays) === "stale") { bumpFor(st, a.id, "staleBeforeFetch"); return "skip"; }
  if ((await store.knownExternal(st.projectId, a.id, [externalId])).has(externalId)) { bumpFor(st, a.id, "duplicates"); return "skip"; }

  bumpFor(st, a.id, "pagesTotal");
  if (!st.budget.quote("page", {})) { st.stop = "budget"; return "skip"; }
  let page: FetchedPage;
  const charge = (): boolean => { if (!st.budget.quote("page", {})) { st.stop = "budget"; return false; } st.budget.spend("page", {}); return true; };
  try {
    st.budget.spend("page", {}); // spent when the call is made, so failed and billed-but-failed calls still count
    page = await fetchWithRetry(a, url, charge, { pay: payHook(st, a) });
  } catch (e) {
    if (stopOnFatal(st, e)) return "skip";
    if (e instanceof SourceError && e.kind === "blocked") bumpFor(st, a.id, "blocked");
    else if (e instanceof SourceError && e.kind === "not_found") bumpFor(st, a.id, "notFound");
    else { logFailure("listener.fetch", e); bumpFor(st, a.id, "fetchFailed"); if (e instanceof SourceError) { bumpFor(st, a.id, `fetchFailed:${e.kind}`); if (e.status) bumpFor(st, a.id, `fetchFailed:${e.kind}:${e.status}`); } }
    return "skip";
  }
  bumpFor(st, a.id, "pagesRead");

  const fromText = postedAt({ pageText: page.text, fetchedAt: new Date(page.fetchedAt), url });
  if (fromText.basis === "page_text") age = fromText;
  const verdict = gate(age.at, st.now, ageDays);
  if (verdict === "stale") { bumpFor(st, a.id, "staleAfterFetch"); return "fetched"; }
  if (verdict === "unknown") bumpFor(st, a.id, "ageUnknown");

  const title = normalisePostText(page.title || hit.title, 300);
  const body = normalisePostText(page.text);
  const text = `${title}\n${body}`;
  const late = matchesNegative(text, st.negatives, SELF_PROMO_NEGATIVES);
  if (late) { bumpFor(st, a.id, late === "self_promotion" ? "selfPromotion" : "negativeKeyword"); return "fetched"; }

  const textHash = sha256(text), nearHash = simhash64(text), urlHash = sha256(url);
  if (await store.findNear(st.projectId, urlHash, nearHash)) { bumpFor(st, a.id, "nearDuplicates"); return "fetched"; }

  const language = detectLanguage(text);
  const src = await ledger.addSource({
    id: newSourceId(), projectId: st.projectId, url, sourceType: a.sourceType ?? "post", fetchedAt: new Date(page.fetchedAt).toISOString(),
    publishedAt: age.at?.toISOString(), language, text, textHash, threadKey: url,
  });
  const post: Post = {
    id: newPostId(), projectId: st.projectId, source: a.id, externalId, url, urlHash, textHash, nearHash, kind: q.intent === "pain" ? "pain" : "mention",
    community: hit.community ?? subreddit(url), engagement: page.engagement ?? hit.engagement, title, language, threadType: "thread",
    postedAt: age.at?.toISOString(), ageBasis: age.basis, firstSeenAt: st.now.toISOString(), ledgerSourceId: src.id,
  };
  const { inserted } = await store.insertPosts([post]);
  if (inserted.length === 0) { bumpFor(st, a.id, "duplicates"); return "fetched"; }
  bumpFor(st, a.id, "newPosts");
  if (isViral({ engagement: post.engagement, communitiesSeen: 1 })) bumpFor(st, a.id, "viral");
  return "new";
}

/** C3: only the adapters the class pack allows; each one left out is counted per adapter. None left stops the run as not_in_pack. */
function packAdapters(deps: ListenerDeps, st: RunState): SourceAdapter[] {
  const allowed = st.allowed;
  if (!allowed) return deps.adapters;
  const kept = deps.adapters.filter((a) => allowed.has(a.id));
  for (const a of deps.adapters) if (!allowed.has(a.id)) bumpFor(st, a.id, "not_in_pack");
  if (kept.length === 0 && deps.adapters.length > 0) st.stop = "not_in_pack";
  return kept;
}

export async function collect(deps: ListenerDeps, st: RunState): Promise<void> {
  const maxAge = deps.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS;
  const ageDays = Math.max(1, Math.min(maxAge, (st.now.getTime() - st.windowFrom.getTime()) / DAY_MS));
  const maxPages = deps.maxSearchPages ?? 3;
  for (const a of packAdapters(deps, st)) {
    for (const q of st.queries) {
      for (let page = 0; page < maxPages && !st.stop; page++) {
        const jobKey = jobKeyOf(a.id, q.hash, maxAge, st.now, page);
        if (await deps.store.jobDone(st.projectId, jobKey)) continue; // resumed run: this page is finished
        if (!st.budget.quote("page", {})) { st.stop = "budget"; break; }
        if (!(await holdLease(deps, st))) return;
        let res;
        try {
          st.budget.spend("page", {}); // charged when made, even if it fails
          res = await a.search(q, page, { pay: payHook(st, a), fromDate: st.windowFrom.toISOString().slice(0, 10) });
          for (const [k, n] of Object.entries(a.takeCounts?.() ?? {})) bumpFor(st, a.id, k, n);
        } catch (e) {
          for (const [k, n] of Object.entries(a.takeCounts?.() ?? {})) bumpFor(st, a.id, k, n);
          if (stopOnFatal(st, e)) break;
          logFailure("listener.search", e);
          bumpFor(st, a.id, "queryFailed");
          await deps.store.recordJob({ projectId: st.projectId, runId: st.runId, jobKey, queryHash: q.hash, source: a.id, page, status: "failed", newRows: 0, fetched: 0 });
          break; // one failing query never kills the run
        }
        if (page === 0) bumpFor(st, a.id, "queries");
        let newRows = 0, fetched = 0;
        for (const hit of res.hits) {
          if (st.stop) break;
          bumpFor(st, a.id, "hits");
          const before = st.counts.pagesRead ?? 0;
          let r: Awaited<ReturnType<typeof handleHit>> = "skip";
          try {
            r = await handleHit(deps, st, a, q, hit, ageDays);
          } catch (e) {
            logFailure("listener.hit", e); // one hostile or broken page must not crash the run or loop it forever
            bumpFor(st, a.id, "hitFailed");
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
