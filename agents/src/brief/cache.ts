import { createHash } from "node:crypto";
import type pg from "pg";

export type CachedPage = { finalUrl: string; title: string; lang?: string; text: string; textHash: string; truncated: boolean; jsShell: boolean; rendered?: boolean; renderTried?: boolean; fetchedAt: string };

/** Cache of cleaned page text. Only PUBLIC pages are ever fetched, so it is keyed by URL alone and shared across projects.
 * (never raw HTML), keyed by URL hash, short retention. */
export interface PageCache {
  get(urlHash: string, now: Date): Promise<CachedPage | null>;
  put(urlHash: string, page: CachedPage, ttlMs: number): Promise<void>;
}

export const hashUrl = (url: string) => createHash("sha256").update(url).digest("hex");
export const hashText = (text: string) => createHash("sha256").update(text).digest("hex");

export function memoryPageCache(): PageCache {
  const m = new Map<string, { page: CachedPage; expires: number }>();
  return {
    async get(h, now) {
      const e = m.get(h);
      return e && e.expires > now.getTime() ? e.page : null;
    },
    async put(h, page, ttlMs) {
      m.set(h, { page, expires: new Date(page.fetchedAt).getTime() + ttlMs });
    },
  };
}

export function pgPageCache(pool: pg.Pool): PageCache {
  return {
    async get(h, now) {
      const r = await pool.query("SELECT outcome, cleaned_text, text_hash, page_lang, fetched_at FROM app.fetch_cache WHERE url_hash = $1 AND expires_at > $2", [h, now]);
      const row = r.rows[0];
      if (!row) return null;
      const meta = JSON.parse(row.outcome) as Omit<CachedPage, "text" | "textHash" | "lang" | "fetchedAt">;
      return { ...meta, text: row.cleaned_text ?? "", textHash: row.text_hash, lang: row.page_lang ?? undefined, fetchedAt: new Date(row.fetched_at).toISOString() };
    },
    async put(h, page, ttlMs) {
      const { text, textHash, lang, fetchedAt, ...meta } = page;
      await pool.query("DELETE FROM app.fetch_cache WHERE expires_at < now()"); // expired rows are never read; drop them as we go
      await pool.query(
        `INSERT INTO app.fetch_cache (url_hash, fetched_at, expires_at, outcome, cleaned_text, text_hash, page_lang)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (url_hash) DO UPDATE SET fetched_at = EXCLUDED.fetched_at, expires_at = EXCLUDED.expires_at,
           outcome = EXCLUDED.outcome, cleaned_text = EXCLUDED.cleaned_text, text_hash = EXCLUDED.text_hash, page_lang = EXCLUDED.page_lang`,
        [h, new Date(fetchedAt), new Date(new Date(fetchedAt).getTime() + ttlMs), JSON.stringify(meta), text, textHash, lang ?? null],
      );
    },
  };
}
