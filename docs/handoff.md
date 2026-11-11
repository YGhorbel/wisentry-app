# Wisentry build handoff

## State
- Landing page (/) DONE per 'Landing page spec v2' in design-brief.md. Designed (OpenDesign landing.html), built, reviewed PASS at 375 and 1440. The sample report was replaced by the Sources hub (SourcesHub.tsx, commit b9a38ad on feat/sources-hub). Lint clean, build OK, 19/19 tests (checked 2026-10-29).
- Waitlist backend LIVE since 2026-11-03 on AWS (wisentry.us): form saves signups to Aurora, sends an SES welcome email and a Slack ping. Verified end to end. Architecture and rules are in CLAUDE.md; operations are in docs/runbook-aws.md; learning notes in docs/learning-waitlist-backend.md. Every merge to main deploys automatically.
- Scope: founder said we are still on the landing page only. Do NOT start pricing/about/faq until told.
- /features exists (built by a side session from the OLD brief, before the spec change). It is unlinked, out of scope, copy needs redoing from the new spec before use. It lives in src/app/features/ (own layout with the old shared Header/Footer), src/components/features/, tests/features.test.tsx.

## Agent system decisions (brick 0, recorded 2026-11-05)
Design: `docs/agents-system/` (branch `docs/agents-system-design`). Build status: `docs/agents-system/04-build-order.md`.
- D1: Postgres for Mastra in dev = `pgvector/pgvector:pg17` container; Aurora later (AWS step).
- D2: Mastra runs as a separate server in `agents/`; Next never calls a model.
- D3: app auth still open; a fixed dev session is used while building (refused when `DEPLOY_ENV=production`).
- D5: test models hosted: generator on Ollama Cloud, judge on Gemini (a different provider). No local models. Embeddings via AWS Bedrock: D12 decided 2026-11-07, `cohere.embed-v4:0` at 1024 dimensions.
- D6: traces and metrics in the same Postgres via `PostgresStoreVNext` (no DuckDB).
- D9: decided 2026-11-07 by the founder: objection mining is in the MVP scope (brick 6, mode `objections`). Experiments (I18) stay in brick 10.
- Gateway only runs when `DEPLOY_ENV=development` (allowlist).
- Env var names: `.env.example` (root) and `agents/.env.example`. Values only in gitignored `.env` files.

## Deferred (saved for later)
- StartupInput (URL field, 'Discover my audience', manual toggle) is parked in src/components/landing/StartupInput.tsx, unused, tested in tests/startup-input.test.tsx. Re-add when the live report flow exists.
- Landing CTAs are now 'Get started' (-> #sources) and 'Book a demo' (NEXT_PUBLIC_BOOK_DEMO_URL, else https://meet.google.com/new). Need real booking URL and signup route.
- /features page (old brief) and pricing/about/faq not started.

## Product
- resources/ is a COMPETITOR (Revnu): never reuse its claims or prices. Wisentry = evidence-grounded AI market intelligence for B2C founders: where customers are, what they need, what to test next. The only backend is the waitlist; the report/URL-submit flow has no backend yet and shows an honest 'not available yet' message.

## OpenDesign
- Daemon http://127.0.0.1:7456 (API only). Project 'Wisentry website' (id wisentry-website-c210). Approved: landing.html. Stale: index.html, home.html, features.html, features2.html (features2 matches old brief).
- Preview: http://127.0.0.1:7456/api/projects/wisentry-website-c210/raw/landing.html

## Stack
- Next.js 16 + TS + Tailwind 4. Landing in src/components/landing/* (sample data in sample-data.ts, sample-categories.ts; styles landing.css), src/lib/track.ts (no-op funnel events; signup_started defined, not called). Dev: npm run dev (port 3000). `npm run build && npm test` passes.
- Logos in public/brand/ unmodified.

## Decisions
- Landing nav: logo, How it works, Sources, CTA only (no Community/Pricing/Features/About/FAQ).
- No privacy/terms links (pages do not exist). Subagents may use the Browser pane (user allowed it).

## Open issues
- Old home CSS left unused in globals.css; cleanup optional.
- Needs a report backend before the form can generate reports; sample data must stay labelled SAMPLE.
- Waitlist follow-ups (low impact, from the PR 28 review): check the Turnstile `hostname` in the siteverify reply; the www redirect drops query strings (UTM); prune old `waitlist_attempts` rows; pin GitHub Actions by SHA; add a secret origin header between CloudFront and the load balancer (the CloudFront prefix list is shared by all customers); wait for the Turnstile token before enabling submit. Also: owner to review a week-old CloudTrail for failed AssumeRole attempts from Vercel's account.
- Placeholders/decisions for founder: data sources and coverage, privacy/terms pages, community, free-preview limits.
- Reviewer notes unverified: side-by-side visual compare of every section; first Tab press lands on the report tabpanel (check tabindex); mobile menu items.

## Inspiration credits
- **Elmo** (github.com/elmohq/elmo, MIT, Copyright (c) 2026 Blue Whale Software, LLC): idea source for the AI-visibility data model, metrics and judge design (V1/V2, `docs/superpowers/plans/2026-11-11-v1-v2-dashboard-visibility.md`). No code is copied or run. `src/lib/dashboard/{visibility,share-of-voice}.ts` and `visibility-bar.tsx` already say "adapted from Elmo" in comments; their code is our own implementation of the same ratios. If a snippet is ever copied, that file gets Elmo's MIT notice.
- **career-ops** (MIT): patterns P1 to P10 in `docs/agents-system/05-career-ops-reuse.md`; no code ported.
