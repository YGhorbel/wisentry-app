import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { Marked } from "marked";

/** Server-only: reads `content/guides/*.md`. Drop a file in that folder and it becomes /guides/<filename>. */
export const GUIDES_DIR = path.join(process.cwd(), "content", "guides");

export type GuideMeta = {
  slug: string;
  title: string;
  summary: string;
  topic: string;
  /** Card cover art key (see docs/guides-cover-system.md); empty or unknown falls back to a plain cover. */
  cover: string;
  /** "pillar" guides get the dark cover; everything else is a cluster (light). */
  role: "pillar" | "cluster";
  /** YYYY-MM-DD */
  date: string;
  draft: boolean;
  readMinutes: number;
};

export type Guide = GuideMeta & { html: string };

const WPM = 220;
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const md = new Marked({
  gfm: true,
  // The page title is the only h1, so any "# Heading" in a guide body is demoted to h2.
  walkTokens(token) {
    if (token.type === "heading" && token.depth === 1) token.depth = 2;
  },
});

export function readMinutes(text: string): number {
  const words = text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return Math.max(1, Math.round(words / WPM));
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** YAML turns an unquoted `2026-11-01` into a Date; normalise both forms to YYYY-MM-DD. */
function toDate(value: unknown, file: string): string {
  const s = value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString().slice(0, 10) : str(value);
  if (!DATE_RE.test(s)) throw new Error(`Guide "${file}": front matter "date" must be YYYY-MM-DD.`);
  return s;
}

/** Parses one guide file. Throws (naming the file) when required front matter is missing. */
export function parseGuide(slug: string, raw: string, file = `${slug}.md`): Guide {
  const { data, content } = matter(raw);
  const title = str(data.title);
  const summary = str(data.summary);
  if (!title) throw new Error(`Guide "${file}": front matter "title" is required.`);
  if (!summary) throw new Error(`Guide "${file}": front matter "summary" is required.`);
  // Content is trusted, in-repo markdown, so its HTML output is rendered as-is.
  const html = (md.parse(content, { async: false }) as string)
    .replaceAll("<table>", '<div class="gd-table" role="region" aria-label="Table" tabindex="0"><table>')
    .replaceAll("</table>", "</table></div>");
  return {
    slug,
    title,
    summary,
    topic: str(data.topic) || "Guide",
    cover: str(data.cover),
    role: str(data.role) === "pillar" ? "pillar" : "cluster",
    date: toDate(data.date, file),
    draft: data.draft === true,
    readMinutes: readMinutes(content),
    html,
  };
}

function readAll(dir: string): Guide[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => {
      const slug = f.slice(0, -3);
      if (!SLUG_RE.test(slug)) throw new Error(`Guide "${f}": filename must be lowercase letters, numbers and dashes.`);
      return parseGuide(slug, fs.readFileSync(path.join(dir, f), "utf8"), f);
    });
}

/** Published guides (drafts hidden), newest first. */
export function getGuides(dir = GUIDES_DIR): Guide[] {
  return readAll(dir)
    .filter((g) => !g.draft)
    .sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
}

/** One published guide, or null for unknown slugs and drafts. */
export function getGuide(slug: string, dir = GUIDES_DIR): Guide | null {
  if (!SLUG_RE.test(slug)) return null;
  return getGuides(dir).find((g) => g.slug === slug) ?? null;
}

const DATE_FMT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** "1 Nov 2026" from "2026-11-01", independent of the server's time zone. */
export function formatGuideDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return DATE_FMT.format(Date.UTC(y, m - 1, d));
}
