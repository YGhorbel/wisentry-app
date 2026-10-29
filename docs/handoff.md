# Wisentry build handoff

## State
- Landing page (/) DONE per 'Landing page spec v2' in design-brief.md. Designed (OpenDesign landing.html), built, reviewed PASS at 375 and 1440. The sample report was replaced by the Sources hub (SourcesHub.tsx, commit b9a38ad on feat/sources-hub). Lint clean, build OK, 19/19 tests (checked 2026-10-29).
- Scope: founder said we are still on the landing page only. Do NOT start pricing/about/faq until told.
- /features exists (built by a side session from the OLD brief, before the spec change). It is unlinked, out of scope, copy needs redoing from the new spec before use. It lives in src/app/features/ (own layout with the old shared Header/Footer), src/components/features/, tests/features.test.tsx.

## Deferred (saved for later)
- StartupInput (URL field, 'Discover my audience', manual toggle) is parked in src/components/landing/StartupInput.tsx, unused, tested in tests/startup-input.test.tsx. Re-add when the live report flow exists.
- Landing CTAs are now 'Get started' (-> #sources) and 'Book a demo' (NEXT_PUBLIC_BOOK_DEMO_URL, else https://meet.google.com/new). Need real booking URL and signup route.
- /features page (old brief) and pricing/about/faq not started.

## Product
- resources/ is a COMPETITOR (Revnu): never reuse its claims or prices. Wisentry = evidence-grounded AI market intelligence for B2C founders: where customers are, what they need, what to test next. No backend yet: URL submit shows an honest 'not available yet' message, no network calls.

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
- Needs real backend before the form can generate reports; sample data must stay labelled SAMPLE.
- Placeholders/decisions for founder: data sources and coverage, privacy/terms pages, community, free-preview limits.
- Reviewer notes unverified: side-by-side visual compare of every section; first Tab press lands on the report tabpanel (check tabindex); mobile menu items.
