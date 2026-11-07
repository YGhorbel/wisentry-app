import type { LinkupClient } from "../../linkup/client";
import { absoluteDate } from "../freshness";
import { normalisePostText } from "../normalise";
import { blockedDomains, entryForUrl, isQueryable, queryable, type DomainEntry, type DomainType } from "./domains";
import { SourceError, type CallOpts, type FetchedPage, type SearchHit, type SearchQuery, type SourceAdapter } from "./types";

/**
 * Linkup as a Listener source (rung 4, plan B), one adapter per domain type. Source-agnostic: it knows the allow-list, not any site.
 * Everything Linkup returns is untrusted data: results are kept only when their host is a queryable allow-list entry of this adapter's
 * type, text is normalised and capped, and nothing in a result can change a query, a domain list, a URL we call or a budget.
 * Only Linkup search and fetch are called; we never fetch a site ourselves. R5 and per-site terms stay open for every entry.
 */
export type LinkupAdapterOpts = {
  client: LinkupClient;
  domains: DomainEntry[];
  type: Exclude<DomainType, "competitor">;
  depth?: "fast" | "standard";
  maxResults?: number;
  clock: () => Date;
};

const DAY_MS = 86_400_000;
const MAX_TITLE = 300;
const MAX_SNIPPET = 2000;
const MAX_PAGE = 200_000;
const SHORT_PAGE = 400;
const CHALLENGE_MAX = 3000; // a long page that merely mentions the phrase is not a challenge page
const CHALLENGE = /prove your humanity|verify you are (a )?human|are you a robot/i;
const ymd = (d: Date): string => d.toISOString().slice(0, 10);
const looksBlocked = (md: string): boolean => md.length < CHALLENGE_MAX && CHALLENGE.test(md);

export function linkupAdapter(o: LinkupAdapterOpts): SourceAdapter {
  const maxResults = o.maxResults ?? 15;
  let counts: Record<string, number> = {};
  const count = (k: string): void => { counts[k] = (counts[k] ?? 0) + 1; };
  const own = (url: string): DomainEntry | undefined => {
    const e = entryForUrl(o.domains, url);
    return e && e.type === o.type && isQueryable(e) ? e : undefined;
  };
  const needPay = (opts: CallOpts): NonNullable<CallOpts["pay"]> => {
    if (!opts.pay) throw new Error("a paid source needs the run budget's pay hook"); // a paid adapter is never run unpriced
    return opts.pay;
  };

  return {
    id: `linkup:${o.type}`,
    paid: true,
    pageSize: maxResults,
    takeCounts() { const c = counts; counts = {}; return c; },

    async search(q: SearchQuery, page: number, opts: CallOpts) {
      const pay = needPay(opts);
      const include = queryable(o.domains, o.type).map((d) => d.domain);
      // A target community ("r/name") names a community-type source; other types would search for the label as plain words.
      if (page > 0 || include.length === 0 || (q.community && o.type !== "community")) return { hits: [], hasMore: false }; // Linkup has no pagination
      const exclude = blockedDomains(o.domains, o.type);
      const now = o.clock();
      const results = await o.client.search({
        q: q.community ? `${q.community} ${q.text}` : q.text,
        depth: o.depth ?? "standard", outputType: "searchResults",
        includeDomains: include, ...(exclude.length ? { excludeDomains: exclude } : {}),
        fromDate: opts.fromDate ?? ymd(new Date(now.getTime() - 14 * DAY_MS)), toDate: ymd(now), maxResults,
      }, pay, opts.signal);
      const hits: SearchHit[] = [];
      for (const r of results) {
        if (r.type !== "text" || !own(r.url)) { count("offAllowlist"); continue; }
        const snippet = normalisePostText(r.content, MAX_SNIPPET);
        const at = absoluteDate(snippet);
        hits.push({ url: r.url, title: normalisePostText(r.name, MAX_TITLE), snippet, ...(at ? { postedAt: at.toISOString(), dated: true } : {}) });
      }
      return { hits, hasMore: false };
    },

    async fetch(url: string, opts: CallOpts): Promise<FetchedPage> {
      const pay = needPay(opts);
      const entry = own(url);
      if (!entry) throw new SourceError("blocked"); // never call Linkup for a URL we did not allow
      const pro = () => o.client.fetch({ url, mode: "pro", renderJs: true }, pay, opts.signal);
      let md: string;
      if (entry.fetch === "pro_js") md = (await pro()).markdown;
      else {
        md = (await o.client.fetch({ url }, pay, opts.signal)).markdown;
        if (md.trim().length < SHORT_PAGE || looksBlocked(md)) md = (await pro()).markdown; // one retry, quoted like any call
      }
      if (looksBlocked(md)) throw new SourceError("blocked");
      if (md.trim().length === 0) throw new SourceError("not_found");
      return { url, title: "", text: md.slice(0, MAX_PAGE), fetchedAt: o.clock().toISOString() };
    },
  };
}
