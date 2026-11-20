import { fetchPage, type FetchDeps, type FetchResult, type TransportReply } from "../brief/fetch";
import { aiAccessIssues, auditAiAccess, llmsResult, type AiAccess, type RobotsState } from "./ai-access";
import { auditCrawl } from "./audit";
import { parsePage, parseXRobots } from "./parse-page";
import { parseSitemap, robotsSitemaps } from "./sitemap";
import { crawlInput, type CrawlInput, type CrawledPage, type Severity, type SiteCrawl } from "./types";

export type CrawlDeps = Omit<FetchDeps, "extraContentTypes"> & {
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
};

const MAX_SITEMAP_FILES = 5;
const TEXT_TYPES = ["text/plain", "xml"];
/** RFC 9309: any 4xx except 429 means "no robots.txt" (everything allowed); 429, 5xx and a failed fetch are unreadable. */
function robotsStateOf(r: FetchResult): RobotsState {
  if (r.ok) return "found";
  return r.reason === "http_error" && r.status !== undefined && r.status >= 400 && r.status < 500 && r.status !== 429 ? "missing" : "error";
}
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function clean(raw: string, origin: string): string | undefined {
  try {
    const u = new URL(raw);
    if (u.origin !== origin) return undefined;
    u.hash = "";
    return u.toString();
  } catch {
    return undefined;
  }
}

/**
 * Our own technical crawl of one site: robots.txt and sitemaps first, then same-origin pages breadth first, up to a cap, with a pause between pages.
 * Every request goes through fetchPage (address guard, robots.txt, size and time limits). No model, no spend. Throws only on invalid input.
 */
export async function crawlSite(rawInput: CrawlInput, deps: CrawlDeps): Promise<SiteCrawl> {
  const { startUrl, pageCap, throttleMs } = crawlInput.parse(rawInput);
  const sleep = deps.sleep ?? realSleep;
  const now = deps.now ?? (() => new Date());
  const startedAt = now().toISOString();
  const start = new URL(startUrl);
  const origin = start.origin;
  const first = clean(startUrl, origin)!;
  const robotsCache = new Map<string, Promise<TransportReply>>(); // one robots.txt fetch per host for this run
  const pageDeps: FetchDeps = { ...deps, robotsCache };
  const textDeps: FetchDeps = { ...pageDeps, extraContentTypes: TEXT_TYPES };

  const robots = await fetchPage(`${origin}/robots.txt`, textDeps);
  const robotsFound = robots.ok;
  // fetchPage reports an unreadable robots.txt as robots_unreachable; the audit detail keeps the 5xx/429 status from the cached reply.
  const robotsStatus = !robots.ok && robots.reason === "robots_unreachable" ? (await robotsCache.get(origin)?.catch(() => undefined))?.status : robots.ok ? undefined : robots.status;
  const robotsState = robotsStateOf(robots);
  const named = robots.ok ? robotsSitemaps(robots.html) : [];
  const sitemapQueue = (named.length ? named : [`${origin}/sitemap.xml`]).map((u) => clean(u, origin)).filter((u): u is string => !!u);
  const sitemapLocs: string[] = [];
  let sitemapFound = false;
  for (let i = 0; i < sitemapQueue.length && i < MAX_SITEMAP_FILES; i++) {
    const r = await fetchPage(sitemapQueue[i]!, textDeps);
    if (!r.ok) continue;
    sitemapFound = true;
    const s = parseSitemap(r.html);
    if (s.kind === "index") for (const l of s.locs) { const c = clean(l, origin); if (c && !sitemapQueue.includes(c)) sitemapQueue.push(c); }
    else sitemapLocs.push(...s.locs);
  }
  const inSitemap = new Set(sitemapLocs.map((l) => clean(l, origin)).filter((u): u is string => !!u));

  const queue: string[] = [first, ...inSitemap];
  const seen = new Set<string>(queue);
  const pages: CrawledPage[] = [];
  const links = new Map<string, string[]>();
  let blockedByRobots = 0;
  let head = 0;
  while (head < queue.length && pages.length + blockedByRobots < pageCap) {
    if (pages.length + blockedByRobots > 0 && throttleMs > 0) await sleep(throttleMs);
    const url = queue[head++]!;
    const res = await fetchPage(url, pageDeps);
    if (!res.ok) {
      if (res.reason === "robots_disallowed" || res.reason === "robots_unreachable") { blockedByRobots++; continue; }
      pages.push({ url, status: res.status ?? 0, failure: res.reason, redirectChain: [], title: "", description: "", h1Count: 0, noindex: false, inSitemap: inSitemap.has(url), linkCount: 0 });
      continue;
    }
    const final = new URL(res.finalUrl);
    const chain = res.chain ?? [];
    const base: CrawledPage = { url, status: res.status, redirectChain: chain, title: "", description: "", h1Count: 0, noindex: false, inSitemap: inSitemap.has(url), linkCount: 0 };
    if (chain.length) base.finalUrl = res.finalUrl;
    if (final.origin !== origin) { pages.push({ ...base, failure: "redirected_offsite" }); continue; }
    const parsed = parsePage(res.html, final);
    const xr = parseXRobots(res.xRobotsTag);
    pages.push({
      ...base, title: parsed.title, description: parsed.description, canonical: parsed.canonical, h1Count: parsed.h1Count, noindex: parsed.noindex, linkCount: parsed.links.length,
      xRobotsNoindex: xr.noindex, xRobotsNofollow: xr.nofollow, hreflang: parsed.hreflang, imagesWithoutAlt: parsed.imagesWithoutAlt,
    });
    links.set(url, parsed.links);
    const fin = clean(res.finalUrl, origin);
    if (fin) seen.add(fin);
    for (const l of parsed.links) if (!seen.has(l)) { seen.add(l); queue.push(l); }
  }

  const issues = auditCrawl({ origin, pages, links, sitemapFound });
  // AI crawler audit: robots.txt per AI bot (skipped when robots.txt is unreadable: unknown is never "allowed"), then llms.txt.
  let llmsType = ""; // fetchPage does not return the content-type, so read it off the llms.txt reply
  const llmsTransport: FetchDeps["transport"] = async (req) => { const r = await textDeps.transport(req); llmsType = r.headers["content-type"] ?? ""; return r; };
  const llms = llmsResult(await fetchPage(`${origin}/llms.txt`, { ...textDeps, transport: llmsTransport, extraContentTypes: [...TEXT_TYPES, "text/markdown"] }), llmsType);
  const paths = pages.map((p) => { const u = new URL(p.url); return u.pathname + u.search; });
  const aiAccess: AiAccess = { robots: robotsState, bots: robots.ok ? auditAiAccess(robots.html, paths) : robotsState === "missing" ? auditAiAccess("", paths) : [], llms };
  issues.push(...aiAccessIssues(aiAccess, origin, robots.ok ? undefined : robotsStatus !== undefined ? String(robotsStatus) : robots.reason));
  const counts: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const i of issues) counts[i.severity]++;
  return {
    startUrl: first, origin, startedAt, finishedAt: now().toISOString(), pageCap, capped: head < queue.length,
    robotsFound, sitemapUrls: inSitemap.size, blockedByRobots, pages, issues, counts, aiAccess,
  };
}
