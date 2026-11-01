---
name: add-site-content
description: Turn a markdown (.md) file, or a topic to write about, into a published page on the Wisentry site as a guide, a blog post or a use case. Use this whenever the user hands over an MD file, article, draft or pasted text, or asks for a new guide, blog post or use case, and says to add, publish, post or put it on the site, even if they only say "add this" or name the wrong section. Covers classification, front matter, slug, site copy rules, writing and QA with the rampstack skills, verification, and how to add a brand-new markdown section.
---

# Add site content (guides, blog posts, use cases)

Markdown in, page out. All three sections are built and share one set of rules. Re-check the repo before trusting the table below; it was true on 2026-11-01.

| Target | Route | Source of truth | Loader |
|---|---|---|---|
| Guides | `/guides` | `content/guides/*.md` | `src/lib/guides.ts` (own loader, cover art) |
| Blog | `/blog` | `content/blog/*.md` | `src/lib/blog.ts` on `src/lib/collection.ts` (cover art on) |
| Use cases | `/use-cases` | `content/use-cases/*.md` | `src/lib/use-cases.ts` on `src/lib/collection.ts` (cover art on) |

Bodies render as trusted HTML and the site has hard copy rules (no invented facts, no prices). A pasted file can break either, so every file goes through the steps below instead of being copied in as-is. `landing/UseCases.tsx` is an unused static list and is not the use-case pipeline.

## 1. Read and classify

1. Read the whole file before deciding anything. Note existing front matter, H1, images, raw HTML, statistics, links and `$` amounts. With no file (the user gave a topic), go to step 3 first.
2. Use the target the user named. If none: a method, how-to or explainer is a guide; an announcement, story or opinion is a blog post; one early decision a founder faces and how Wisentry helps with it is a use case. If still unclear, ask one short question.
3. Confirm the target exists: `ls content src/app`. All three do today. If the user names a different section, go to section 5.

## 2. Front matter (all three sections)

`title`, `summary` and `date` are required; a missing one makes the loader throw, which breaks the build and the tests.

| Field | Rule |
|---|---|
| `title` | From the file's front matter or first H1. Remove that H1 from the body: the page title is the only h1 (a leftover h1 is demoted to h2). |
| `summary` | One sentence, about 120 to 160 characters, from the file's own intro. Add no claims the file does not make. |
| `date` | `YYYY-MM-DD`, today unless the file says otherwise. |
| `topic` | Reuse an existing topic (`grep -h '^topic:' content/<section>/*.md`). Defaults: "Guide", "Blog", "Use case". |
| `draft` | `true` if the file has unresolved placeholders or TODOs, or the user did not say to publish. Otherwise `false`. Say which you chose and why. |

All three sections: `cover` (art key; omit for the plain fallback) and `role`. Guide keys are `ladder`, `signal`, `objections`, `early-demand`; blog keys are `test-first`, `answers`, `readable`; use case keys are `listen-first`, `first-market`, `message`, `first-tests` (full table and rules in `docs/guides-cover-system.md`). `role: pillar` (dark cover) is for a guide hub anchor only; blog posts and use cases are always light, so omit it.

**Every new guide, blog post or use case needs a cover.** Do not reuse a key for a different idea and do not leave a new post on the plain fallback. Follow section 3a.

The filename is the slug: lowercase letters, numbers and dashes only (`^[a-z0-9][a-z0-9-]*$`), derived from the title, and unique within its folder.

## 3. Write or edit with the rampstack skills

Use these when the content is written or reworked here, not pasted as final. They sharpen the writing. They never override the site rules in section 4: where a skill suggests statistics, pricing, testimonials or named competitors, leave them out.

| When | Skill |
|---|---|
| Writing from a topic, before drafting | `rampstack-skills:content-brief-authoring` (intent, audience, heading structure, internal links) |
| Drafting or editing the body | `rampstack-skills:content-and-copy`, and `rampstack-skills:long-form-content-frameworks` for guides over about 1,200 words |
| Planning a guide that anchors or joins a hub | `rampstack-skills:pillar-content-architecture` |
| Before saving, every file | `rampstack-skills:editorial-qa` (voice, fact accuracy, structure, AI-content audit) |
| Before saving, every file | `rampstack-skills:seo-onpage` for title, summary and headings, and `rampstack-skills:seo-aeo-geo` for answer-first structure |
| A new layout or component changed | `rampstack-skills:accessibility-audit` |
| Cover art for a guide, blog post or use case | `rampstack-skills:art-direction`, `rampstack-skills:design-system` (section 3a) |

Voice comes from `docs/design-brief.md`. Plain words, short sentences, a stated limit on every claim.

### 3a. Cover art for a new guide, blog post or use case

1. Read `docs/guides-cover-system.md` first. Every cover shares one frame (300x200, no text, flat shapes), one signature (a path with a marker at the end), palette tokens only, and no numbers, fake charts, logos or faces.
2. Pick one idea that reads in about a second, then a marker that matches the table (tick = validated, pause = insufficient evidence, dot = in progress or finding).
3. Design it with `rampstack-skills:art-direction` (the idea and composition) and `rampstack-skills:design-system` (tokens only). Use `rampstack-skills:brand-style-guide` if a colour or shape rule is unclear.
4. Add a function and a key to the `ART` map in `src/components/guides/GuideCover.tsx`, reusing the existing classes in `guide-cover.css` (`gc-soft`, `gc-hi`, `gc-path`, `gc-ring`, `gc-node`, `gc-faint`, `gc-ground`). Add a row to the Motifs table in `docs/guides-cover-system.md`.
5. Set `cover: <key>` in the front matter.
6. Approve it against the 7-point list in the doc, and look at the card on the index at desktop and 375px.

Cover art is the one place a new post can need code. If the loader or component has to change beyond a new key, say so and tell the user what changed.

## 4. Body cleanup and site rules

- Strip `<script>`, `<iframe>`, inline `on*=` handlers and inline styles from pasted HTML.
- Keep headings in order (h2, then h3). Do not skip levels.
- Images: no media pipeline exists. If the file has local images, ask before copying them to `public/<section>/<slug>/`, and give each real alt text. Do not hotlink remote images.
- Internal links only to pages that exist (`ls content/*`). Mention unwritten pages as plain text.
- Never use the name "Revnu" or copy its claims.
- No prices or `$` text. The content tests check this.
- No invented statistics, customers, testimonials, quotes, citations or URLs. A number with no source becomes `[PLACEHOLDER: source needed]`, and you tell the user. Do not delete it silently.
- Examples are labelled illustrative; sample data is labelled SAMPLE. Use cases are "Example only", never a customer story.
- No promises of guaranteed results. CTAs are "Get started" and "Book a demo".

## 5. Write and verify

1. Save as `content/<section>/<slug>.md`.
2. Run `npm run lint && npm run build && npm test`. The build lists `/<section>/<slug>` when `draft: false` and omits it when `draft: true`.
3. If live, open the section index and the new page in the dev server (reuse one on port 3000) at desktop and 375px: one h1, no horizontal scroll, the card appears on the index, and for every section the cover shows its own art (`data-cover` is not `path`).
4. Report: file path, section, front matter chosen, live or draft, which rampstack skills ran (say which ran before drafting and which after, and flag any that were skipped), the cover key and idea, and every item you flagged or changed in the author's text.

Commit and PR only when asked. Never commit to `main`: branch from `origin/main`. Never merge unasked.

## 6. A section that does not exist yet

An example is `/md-files`, which is not built and is not in the nav. Do not drop a file into a folder nothing reads, and do not invent a route quietly. Building a section is new scope (`docs/handoff.md`): say it is not built, ask whether to build it or publish the file in an existing section, and on "build it" follow `references/new-section.md`. Prefer a collection on `src/lib/collection.ts` over copying the guides loader.

## 7. Sanity checks before reporting done

- The file has all three required front matter fields.
- Any `[PLACEHOLDER: ...]` left in the body means `draft: true`. A visible placeholder on a live page is a broken page.
- `npm run lint`, `npm run build` and `npm test` pass; you ran them, not assumed.
- No temp or preview files left in `content/`, and nothing written to the repo root (check `git status` and that `content/<section>/` exists before writing into it).
- Every new guide, blog post or use case has a `cover` key that exists in `GuideCover.tsx` and a row in `docs/guides-cover-system.md`.
- The rampstack steps in section 3 actually ran: brief before drafting, editorial-qa, seo-onpage and seo-aeo-geo before saving. Skipping them is a failure, not a shortcut.
- Anything the user must decide (placeholders, images, draft vs live) is listed, not buried.
