import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { Marked } from "marked";
import { readMinutes } from "@/lib/guides";

/** Server-only markdown collection (blog, use cases): `content/<dir>/*.md`, filename = slug. Same rules as guides. */
export type EntryMeta = {
  slug: string;
  title: string;
  summary: string;
  topic: string;
  /** Card cover art key (see docs/guides-cover-system.md); only sections with `covers` use it. */
  cover: string;
  /** "pillar" entries get the dark cover; everything else is a cluster (light). */
  role: "pillar" | "cluster";
  /** YYYY-MM-DD */
  date: string;
  draft: boolean;
  readMinutes: number;
};

export type Entry = EntryMeta & { html: string };

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const md = new Marked({
  gfm: true,
  // The page title is the only h1, so any "# Heading" in the body is demoted to h2.
  walkTokens(token) {
    if (token.type === "heading" && token.depth === 1) token.depth = 2;
  },
});

const str = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export function createCollection(folder: string, label: string, defaultTopic: string) {
  const dir = path.join(process.cwd(), "content", folder);

  function toDate(value: unknown, file: string): string {
    const s = value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString().slice(0, 10) : str(value);
    if (!DATE_RE.test(s)) throw new Error(`${label} "${file}": front matter "date" must be YYYY-MM-DD.`);
    return s;
  }

  function parse(slug: string, raw: string, file = `${slug}.md`): Entry {
    const { data, content } = matter(raw);
    const title = str(data.title);
    const summary = str(data.summary);
    if (!title) throw new Error(`${label} "${file}": front matter "title" is required.`);
    if (!summary) throw new Error(`${label} "${file}": front matter "summary" is required.`);
    // Content is trusted, in-repo markdown, so its HTML output is rendered as-is.
    const html = (md.parse(content, { async: false }) as string)
      .replaceAll("<table>", '<div class="gd-table" role="region" aria-label="Table" tabindex="0"><table>')
      .replaceAll("</table>", "</table></div>");
    return {
      slug,
      title,
      summary,
      topic: str(data.topic) || defaultTopic,
      cover: str(data.cover),
      role: str(data.role) === "pillar" ? "pillar" : "cluster",
      date: toDate(data.date, file),
      draft: data.draft === true,
      readMinutes: readMinutes(content),
      html,
    };
  }

  function readAll(from: string): Entry[] {
    if (!fs.existsSync(from)) return [];
    return fs
      .readdirSync(from)
      .filter((f) => f.endsWith(".md"))
      .map((f) => {
        const slug = f.slice(0, -3);
        if (!SLUG_RE.test(slug)) throw new Error(`${label} "${f}": filename must be lowercase letters, numbers and dashes.`);
        return parse(slug, fs.readFileSync(path.join(from, f), "utf8"), f);
      });
  }

  /** Published entries (drafts hidden), newest first. */
  function list(from = dir): Entry[] {
    return readAll(from)
      .filter((e) => !e.draft)
      .sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
  }

  /** One published entry, or null for unknown slugs and drafts. */
  function get(slug: string, from = dir): Entry | null {
    if (!SLUG_RE.test(slug)) return null;
    return list(from).find((e) => e.slug === slug) ?? null;
  }

  return { parse, list, get };
}
