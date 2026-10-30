# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

B2C startup founders, early or pre-launch, often without a marketing team. They reach the site while they are still working out who their customers are, where those customers spend time online, and which market to test first. On the site, their job is to understand within seconds what Wisentry does, look at a real-looking report, and decide whether to try it.

## Product Purpose

This repository is the Wisentry marketing site only. It explains Wisentry and gets founders to start. Wisentry itself is an evidence-grounded AI market intelligence copilot. It answers three questions for a founder:

1. Where are my customers? (platforms, communities, countries, languages)
2. What do they need? (problems, objections, unmet needs)
3. What should I test next? (segments and go-to-market experiments)

The site succeeds when a founder leaves the first screen thinking "I can enter my startup and see something useful", inspects the sample report, and starts.

## Positioning

Every finding is grounded in evidence and open to inspection. Wisentry separates observed signals from AI interpretation and hypotheses, shows sources, dates, uncertainty and counterevidence, and prefers "insufficient evidence" to invented certainty. It is not a chatbot, a generic analytics dashboard, or a marketing-execution tool. It does not run outreach, ads or SEO, and it does not send email for the founder.

## Operating Context

- The product flow the site describes: enter a website URL (Wisentry reads the site), or, with no site yet, describe the startup manually (name optional, industry, what it is, the problem it solves). Pick an objective, see a limited free preview, then register for the full report.
- The MVP report covers an executive insight, an audience map (3–5 segments), geographic opportunities, demand and objections, three GTM experiments, and an evidence explorer.
- Founders evaluate the site by reading the hero, then inspecting the interactive sample report and the example-category demo.

## Capabilities and Constraints

- **No backend exists yet.** The URL-submit flow is intentionally unavailable, and analytics (`src/lib/track.ts`) is a no-op. Copy must not imply live analysis, and there must be no fake loading sequences. Only say "No account needed to start" if it is true.
- **MVP scope:** AI Audience DNA, Social Signal Radar, Country Opportunity Intelligence, Customer Objection Mining, and the evidence-backed report.
- **Roadmap only, never pitched as current:** reaction or adoption forecasting, the Counterfactual Product Lab, research agents, the knowledge graph, closed-loop outcome learning, and the community intelligence network. Never promise guaranteed success or exact behaviour predictions.
- **Business model:** free to use. Referrals and community participation unlock more usage, resources and perks. No prices or `$` text anywhere on the site.
- **Access:** an anonymous visitor gets one limited preview. Registration (name, startup name, email; country optional) unlocks the full report and a saved profile.
- **Stack:** Next 16 / React 19 with `cacheComponents`, Tailwind 4, and Vitest. See `CLAUDE.md`.
- **Undecided:** the Pricing, About and FAQ pages are not started. Privacy and terms pages don't exist yet, so don't link them. The Community link stays out of the nav until community is implemented.

## Brand Commitments

- The name is **Wisentry**. Never use the old or competitor name "Revnu", and never copy its claims, prices, plans or features.
- Voice: direct, plain and confident, with no hype. Use specific CTA labels. Avoid technical jargon on the landing page (embeddings, vector DBs, multi-agent).
- Logos live in `public/brand/` (sources are in `assets/logos/`). Use them as supplied: never redraw, recolour, stretch or add effects.
- CTAs: "Get started" targets `#sources`. "Book a demo" uses `NEXT_PUBLIC_BOOK_DEMO_URL`, falling back to `https://meet.google.com/new`.
- Founder-approved hero copy and section order are in `docs/design-brief.md` (landing spec v2). Visual rules live in that brief, not here.

## Evidence on Hand

- Sample report content lives in `src/components/landing/sample-data.ts` and `sample-categories.ts`. It is illustrative, so it must stay labelled SAMPLE.
- Brand assets are in `public/brand/` (logos, favicon, og-image).
- **None exist:** customers, testimonials, customer logos, case studies, usage stats, accuracy figures, press, or real source URLs. Do not fabricate any of them. Unknown facts get a visible `[PLACEHOLDER: ...]`.

## Product Principles

1. **Show, don't claim.** Let founders inspect a sample report before asking anything of them.
2. **Honest about state.** Never imply research, live analysis or features that don't exist yet.
3. **Evidence over certainty.** Observed, inferred and hypothesised are always visibly different.
4. **One clear next step.** One dominant primary CTA and minimal friction before value.
5. **Founder-first plainness.** Outcomes in plain language, not AI-stack vocabulary.

## Accessibility & Inclusion

WCAG 2.2 AA. Body text at least 4.5:1 and large text at least 3:1. Visible focus states, keyboard access and semantic HTML. Exactly one `h1` per page with logical heading order. No horizontal scroll at 375px. Respect `prefers-reduced-motion`. These rules are enforced partly by tests in `tests/`.
