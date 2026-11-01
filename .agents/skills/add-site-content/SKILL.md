---
name: add-site-content
description: Turn a markdown (.md) file into a published page on the Wisentry site, as a guide, a blog post, or a use case. Use this whenever the user hands over an MD file, article, draft or pasted text and says to add, publish, post or put it on the site, in guides, posts/blog, or use cases, even if they only say "add this" or name the wrong section. Covers front matter, slug, site copy rules, cover choice, verification, and what to do when the target section has no pipeline yet.
---

# Add site content (guides, blog posts, use cases)

Markdown in, page out. Today only **Guides** has a working pipeline. Blog and Use cases are placeholders in the nav, so this skill also says what to do when the target does not exist yet. Re-check the repo before trusting the table below; it was true on 2026-11-01.

| Target | Route | Status | Source of truth |
|---|---|---|---|
| Guides | `/guides` | Built | `content/guides/*.md`, loaded by `src/lib/guides.ts` |
| Blog / posts | `/blog` | Built | `content/blog/*.md`, loaded by `src/lib/blog.ts` (shared `src/lib/collection.ts`) |
| Use cases | `/use-cases` | Built | `content/use-cases/*.md`, loaded by `src/lib/use-cases.ts`; `landing/UseCases.tsx` is still an unused static list |

Why this matters: guide bodies are rendered as trusted HTML, and the site has hard copy rules (no invented facts, no prices). A pasted file can break either, so every file goes through the steps below instead of being copied in as-is.

## 1. Read and classify

1. Read the whole file before deciding anything. Note any existing front matter, H1, images, raw HTML, statistics, links and `$` amounts.
2. Use the target the user named. If they named none: a method, how-to or explainer is a guide; an announcement, story or opinion is a blog post; "how a founder uses Wisentry for X" is a use case. If it is still unclear, ask one short question.
3. Confirm the target exists: `ls content src/app`. If it does not, go to section 3.

## 2. Guides (built)

**Slug.** The filename is the slug: lowercase letters, numbers and dashes only (`^[a-z0-9][a-z0-9-]*$`), derived from the title. It must not already exist in `content/guides/`.

**Front matter.** `title`, `summary` and `date` are required; a missing one makes the loader throw, which breaks the build and the guides tests.

| Field | Rule |
|---|---|
| `title` | From the file's front matter or first H1. Remove that H1 from the body: the page title is the only h1 (a leftover h1 is demoted to h2). |
| `summary` | One sentence, about 120 to 160 characters, taken from the file's own intro. Do not add claims the file does not make. |
| `date` | `YYYY-MM-DD`, today unless the file says otherwise. |
| `topic` | Reuse an existing topic (`grep -h '^topic:' content/guides/*.md`); default is "Guide". |
| `cover` | Art key for the card: `ladder`, `signal`, `objections`, `early-demand`. Pick the closest idea; leave it out for the plain fallback. Rules in `docs/guides-cover-system.md`. |
| `role` | `pillar` only for a hub anchor (dark cover); otherwise omit (cluster, light cover). |
| `draft` | `true` if the file has unresolved placeholders or TODOs, or the user did not say to publish. Otherwise `false`. Always tell the user which you chose and why. |

**Body cleanup.**
- Strip `<script>`, `<iframe>`, inline `on*=` handlers and inline styles from pasted HTML. The body is rendered as-is.
- Keep headings in order (h2, then h3). Do not skip levels.
- Images: no media pipeline exists. If the file has local images, ask before copying them to `public/guides/<slug>/`, and give each real alt text. Do not hotlink remote images.
- Internal links only to guides that exist (`ls content/guides`). Mention unwritten guides as plain text.

**Site rules** (from `CLAUDE.md` and `docs/design-brief.md`; the guides tests check the first two):
- Never use the name "Revnu" or copy its claims.
- No prices or `$` text.
- No invented statistics, customers, testimonials, quotes, citations or URLs. If the file has a number with no source, replace it with `[PLACEHOLDER: source needed]` and tell the user. Do not delete it silently.
- Examples must be labelled illustrative; sample data labelled SAMPLE.
- No promises of guaranteed results. CTAs are "Get started" and "Book a demo".

**Write and verify.**
1. Save as `content/guides/<slug>.md`.
2. Run `npm run lint && npm run build && npm test`. The build output should list `/guides/<slug>` when `draft: false`, and should not list it when `draft: true`.
3. If it is live, open `/guides` and the new page in the dev server (reuse a running one on port 3000 instead of starting a second) and check desktop and 375px: one h1, no horizontal scroll, cover shows.
4. Report: file path, front matter chosen, live or draft, and every item you flagged or changed in the author's text.

Commit and PR only when asked. Never commit to `main`: branch from `origin/main`. Never merge unasked.

## 3. Blog and use cases (not built)

There is no pipeline for them, so do not drop a file into a folder nothing reads, and do not invent a route quietly. Building a section is new scope (`docs/handoff.md` says pages beyond the landing wait for the founder's go-ahead), so:

1. Tell the user plainly that the section is not built yet.
2. Ask one question: build the section now, or publish this file as a guide instead?
3. Only on "build it", follow `references/new-section.md`, then add the file the way section 2 does.

## 4. Quick sanity checks before reporting done

- The file you wrote has all three required front matter fields.
- If any `[PLACEHOLDER: ...]` is still in the body, `draft` is `true`. A visible placeholder on a live page is a broken page.
- `npm run lint`, `npm run build` and `npm test` pass; you ran them, not assumed.
- No temp or preview files left behind in `content/`.
- Anything the user must decide (placeholders, images, draft vs live) is listed, not buried.
