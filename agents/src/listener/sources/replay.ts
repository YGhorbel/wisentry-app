import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { canonicalUrl, externalIdOf } from "../post";
import { SourceError, type FetchedPage, type SearchHit, type SourceAdapter } from "./types";

/**
 * Rung 1 of the validation ladder (04-build-order.md 3.1): serves saved runs, read only, no network.
 * Understands the shape of research/g1-runs (search files `{ q, data: { results } }` and fetched pages
 * `{ url, data: { markdown, data: { title } } }`) and the committed synthetic fixtures in fixtures/listener/.
 * Stored text is internal: this module never logs it.
 */
/** Saved files are small; anything bigger is skipped rather than read into memory. */
const MAX_FILE_BYTES = 5_000_000;
const fold = (s: string): string => s.normalize("NFKC").toLowerCase();
const subredditOf = (url: string): string | undefined => { const m = /\/r\/([^/]+)\//i.exec(url); return m ? `r/${m[1].toLowerCase()}` : undefined; };
const normCommunity = (c: string): string => { const l = c.trim().toLowerCase(); return l.startsWith("r/") ? l : `r/${l}`; };

type Loaded = { hits: Map<string, SearchHit>; pages: Map<string, { title: string; text: string; comments?: number }> };

function* jsonFiles(dir: string): Generator<string> {
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith(".")) continue;
    const p = join(dir, name);
    let st;
    try { st = lstatSync(p); } catch { continue; } // lstat: a symlink (or a loop) is never followed out of the folder
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) yield* jsonFiles(p);
    else if (name.endsWith(".json") && st.size <= MAX_FILE_BYTES) yield p;
  }
}

function load(dir: string): Loaded {
  const out: Loaded = { hits: new Map(), pages: new Map() };
  for (const f of jsonFiles(dir)) {
    let d: any;
    try { d = JSON.parse(readFileSync(f, "utf8")); } catch { continue; } // a damaged saved file is skipped, not fatal
    if (d && typeof d === "object" && Array.isArray(d.data?.results)) {
      for (const r of d.data.results) {
        if (typeof r?.url !== "string" || !r.url.includes("/comments/")) continue;
        try {
          const id = externalIdOf("replay", r.url);
          if (!out.hits.has(id)) out.hits.set(id, { url: canonicalUrl(r.url), title: String(r.name ?? ""), snippet: String(r.content ?? ""), community: subredditOf(r.url) });
        } catch { continue; } // a malformed url in one saved result is skipped, not fatal
      }
    } else if (typeof d?.url === "string" && typeof d?.data?.markdown === "string") {
      try {
        const id = externalIdOf("replay", d.url);
        const c = d.data?.data?.visible_comment_count;
        out.pages.set(id, { title: String(d.data?.data?.title ?? ""), text: d.data.markdown, comments: Number.isInteger(c) && c >= 0 ? c : undefined });
      } catch { continue; }
    }
  }
  return out;
}

export type ReplayOptions = { dir: string; fetchedAt?: string; faults?: Record<string, SourceError> };

/** `faults` keys: a canonical page URL (fetch) or `search:<query text>` / `search:<query hash>`. */
export function replayAdapter(opts: ReplayOptions): SourceAdapter {
  let loaded: Loaded | undefined;
  const data = (): Loaded => (loaded ??= load(opts.dir));
  const pageSize = 10;
  return {
    id: "replay",
    paid: false,
    pageSize,
    async search(q, page) {
      const fault = opts.faults?.[`search:${q.text}`] ?? opts.faults?.[`search:${q.hash}`];
      if (fault) throw fault;
      const words = fold(q.text).split(/\s+/).filter(Boolean);
      const comm = q.community ? normCommunity(q.community) : undefined;
      const all = [...data().hits.values()]
        .filter((h) => (!comm || h.community === comm) && words.every((w) => fold(`${h.title} ${h.snippet}`).includes(w)))
        .sort((a, b) => (a.url < b.url ? -1 : 1));
      const start = page * pageSize;
      return { hits: all.slice(start, start + pageSize), hasMore: all.length > start + pageSize };
    },
    async fetch(url) {
      const key = canonicalUrl(url);
      const fault = opts.faults?.[key];
      if (fault) throw fault;
      const p = data().pages.get(externalIdOf("replay", url));
      if (!p) throw new SourceError("not_found", 404);
      const page: FetchedPage = {
        url: key, title: p.title, text: p.text, fetchedAt: new Date(opts.fetchedAt ?? Date.now()).toISOString(),
        ...(p.comments !== undefined ? { engagement: { comments: p.comments } } : {}),
      };
      return page;
    },
  };
}

/** LISTENER_REPLAY_DIR, else the saved research runs next to the repo; undefined when neither exists (CI, other machines). */
export function g1RunsDir(env: Record<string, string | undefined> = process.env): string | undefined {
  const explicit = env.LISTENER_REPLAY_DIR?.trim();
  const dir = explicit || fileURLToPath(new URL("../../../../../research/g1-runs", import.meta.url));
  return existsSync(dir) ? dir : undefined;
}
