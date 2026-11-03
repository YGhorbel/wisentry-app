# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev                          # next dev, port 3000
npm run build && npm test            # the verification pair (also run in CI, after lint)
npm run lint                         # eslint (flat config, next core-web-vitals + typescript)
npx vitest run tests/home.test.tsx   # single test file
npx vitest run -t "one h1"           # single test by name
npm run db:migrate                   # apply drizzle/*.sql to Aurora (needs DB_CLUSTER_ARN, DB_SECRET_ARN)
(cd infra && npm test)               # CDK assertion tests (separate package, not part of the root test run)
```

CI (`.github/workflows/ci.yml`) runs `npm ci`, lint, test, build on Node 22 for PRs to and pushes on `main`. Every push to `main` also runs `.github/workflows/deploy.yml`, which deploys to AWS (see Architecture).

## Next.js version warning

This is Next 16 / React 19 with breaking changes versus typical training data (`AGENTS.md` says so; `next dev` re-adds that block). Read the relevant guide in `node_modules/next/dist/docs/` before writing Next-specific code. `next.config.ts` enables `cacheComponents` and `partialPrefetching`, and wires Tailwind 4 through `@tailwindcss/turbopack` for `*.css`.

## Architecture

Marketing site for Wisentry (AI market intelligence for B2C founders). The only backend is the waitlist (below): the URL-submit/report flow is intentionally unavailable and `src/lib/track.ts` is a no-op analytics hook.

- **Waitlist backend** (live at https://wisentry.us, AWS us-east-1): `landing/WaitlistDialog.tsx` calls the Server Action in `src/app/actions/waitlist.ts`, which runs `joinWaitlist` in `src/server/waitlist/service.ts`: honeypot, Cloudflare Turnstile, per-IP rate limit, server-side validation, then a Postgres upsert. Only that save decides success; the SES welcome email and the Slack ping run afterwards and never fail the submit. Dependencies are injected (`JoinDeps`) so tests use fakes; with no AWS env vars, local dev uses an in-memory store and only logs "would send". Production (`DEPLOY_ENV=production`) fails fast on missing config (`src/server/config.ts`, `src/lib/build-env.ts`). Logs and Slack text must never contain emails or idea text. Aurora is reached over the RDS Data API (`src/server/db/`, tables in `drizzle/`); apply changes with `npm run db:migrate` (`scripts/migrate.mjs`), never `drizzle-kit migrate`, which exits silently with this driver.
- **Infra and deploy:** `infra/` is an AWS CDK package (own `node_modules`, excluded from the root tsconfig). `Dockerfile` builds a standalone Next image run on ECS Fargate behind CloudFront; `deploy.yml` signs in with GitHub OIDC (no stored AWS keys). Setup, deploys, rollbacks and the signups query are in `docs/runbook-aws.md`; design and plan are in `docs/superpowers/`.
- `src/app/page.tsx` is the only live page. It composes `src/components/landing/*` sections inside `ReportProvider` (`ReportContext.tsx`), which holds the shared category/objective/tab/segment state so `SampleReport`, `ExamplePicker` and friends stay in sync. `ScrollPanel` groups the sections into a panel that rises over the fixed hero gradient (`HeroBoxes`), driven by scroll + `prefers-reduced-motion`.
- Markdown sections: `content/guides`, `content/blog` and `content/use-cases` (filename = slug, front matter `title`, `summary`, `date`, optional `draft`). Guides use `src/lib/guides.ts`; blog and use cases share `src/lib/collection.ts` and `src/components/content/`. See `.claude/skills/add-site-content`.
- All report content is static data in `landing/sample-data.ts` and `sample-categories.ts`. It must stay labelled SAMPLE/illustrative.
- Landing styles live in `landing/landing.css` (imported by `page.tsx`); design tokens are in the Tailwind `@theme` block in `src/app/globals.css`. Fonts (Space Grotesk, Inter, JetBrains Mono) load via `next/font` in `src/app/layout.tsx`.
- Logos are served from `public/brand/` and must not be modified; `assets/logos/` holds the source files.
- Parked/out-of-scope code that is still in the tree: `landing/StartupInput.tsx` (unused, but tested in `tests/startup-input.test.tsx`), and `/features` (`src/app/features/`, `src/components/features/`, shared `Header`/`Footer`), which is unlinked and built from an outdated brief. `/faqs` is built (data in `src/app/faqs/faq-data.ts`, FAQPage schema from the same data). Pricing/about pages are not started and should not be until requested.
- Tests are Vitest + Testing Library on jsdom, `tests/**/*.test.tsx` only; the `@` alias maps to `src/`. Tests that render scroll-driven components stub `window.matchMedia`.

## Product and copy rules

`docs/design-brief.md` (colours, type, logo rules, voice, landing spec v2) and `docs/handoff.md` (current state, deferred items, open issues) are the source of truth. Key constraints enforced partly by tests:

- Never use the old/competitor name "Revnu" or copy its claims; no prices or `$` text on the landing page.
- No invented stats, customers, testimonials, citations or URLs; unknown facts get a visible `[PLACEHOLDER: ...]`.
- Exactly one `h1` per page; no horizontal scroll at 375px; respect reduced motion.
- Signal Lime only on Night/Ink backgrounds; text on azure is white only.
- CTAs: "Get started" targets `#sources`; "Book a demo" uses `NEXT_PUBLIC_BOOK_DEMO_URL`, falling back to `https://meet.google.com/new`. `NEXT_PUBLIC_SITE_URL` sets `metadataBase`.

`.claude/agents/` defines designer/builder/reviewer agents that work from OpenDesign artifacts (project "Wisentry website").
