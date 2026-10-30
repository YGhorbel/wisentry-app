# Wisentry Product Brief (MVP, roadmap, landing page brief)

Reference document. Saved verbatim from the founder's brief. See `design-brief.md` for the visual and copy rules and `handoff.md` for current state.

## MVP priorities

### A. AI Audience DNA
Discover customer segments, needs, relevant platforms, languages, communities, and geographic signals. Show the evidence and confidence behind each finding.

### B. Social Signal Radar
Detect meaningful shifts in permitted public conversations:

* Unmet demand: recurring requests for an inadequately served solution.
* Competitor dissatisfaction: complaints about pricing, complexity, missing features, or support.
* Emerging behavior: new workflows, communities, or use cases gaining attention.
* Buying intent: people asking for recommendations, alternatives, or tools.
* Market shifts: movement from curiosity to practical adoption.

A signal score can consider frequency, growth rate, independent source diversity, recency, relevance, and buying intent. Distinguish real trends from viral posts, duplicates, and small samples.

### C. Country Opportunity Intelligence
Compare possible markets using:

* Relevant audience presence in available sources.
* Problem intensity and recurrence.
* Competitive pressure and available alternatives.
* Purchase-readiness signals.
* Language and localization needs.
* Distribution feasibility and estimated acquisition-cost considerations.
* Public market statistics and other independent evidence.

Social media volume is not TAM. Country recommendations should combine multiple evidence types and clearly state data gaps.

### D. Customer Objection Mining
Cluster and prioritize reasons people might reject a product: price sensitivity, lack of trust, complexity, weak differentiation, missing features, or preference for free alternatives. Link objections to evidence and translate them into product or messaging experiments.

### E. Evidence-backed report
Produce a structured report with sources, dates, signal strength, uncertainty, contradictory evidence, and actions. This is the main user deliverable for the first version.

## Differentiation and later roadmap

### F. Counterfactual Product Lab
Let founders compare scenarios such as:

* Freemium versus subscription.
* Students versus professionals.
* Privacy-led versus convenience-led positioning.
* France versus Germany as a launch market.
* Short versus long onboarding.

Compare assumptions, supporting evidence, expected trade-offs, and unknowns. Potential techniques include predictive models, Bayesian updating, scenario generation, and causal analysis where suitable data exists. Observational social data alone does not establish causality.

### G. Research agents
A workflow orchestrator can delegate bounded tasks to:

* Audience Agent: discovers and segments audiences.
* Market Agent: compares countries and market context.
* Voice-of-Customer Agent: extracts needs, objections, and alternatives.
* GTM Agent: recommends experiments.
* Evidence/Evaluation layer: checks source provenance, contradiction, and output quality.

Use an explicit, testable workflow first; adopt multi-agent patterns only where they improve performance.

### H. Market Knowledge Graph
Connect problems, audience segments, products, competitors, countries, platforms, and adoption barriers. Enable questions such as: "Which customer problems appear underserved in France, and what public evidence supports that?"

### I. Evidence and Confidence Engine
For each important claim, retain source links, dates, source diversity, evidence volume, counterevidence, confidence, and whether it is observed, inferred, or hypothesized. Prefer "insufficient evidence" over fabricated certainty.

### J. Closed-loop learning system
Let founders record actual experiment outcomes: impressions, clicks, signups, activation, conversion, and interview feedback. Compare forecasts with outcomes and improve recommendations. This could become a defensible dataset linking market signals to real startup outcomes.

### K. Community Intelligence Network
With explicit consent, members can contribute structured market observations, experiment results, failed launches, and customer discoveries. Aggregate responsibly and protect privacy. Contributions should be moderated and should not expose personal data.

## End-to-end user journey

1. Describe startup: Enter a website URL or manually input the startup name (optional), industry, product description, and problem being solved.
2. Understand the product: Wisentry extracts relevant information from the public website and presents its interpretation for confirmation.
3. Choose an objective: Discover my audience, compare countries, validate demand, understand competitors, or find early adopters.
4. Generate preview: Show several useful findings, one sample audience segment, and public evidence.
5. Register to unlock: Account creation reveals the full report and enables saving the startup profile.
6. Act on intelligence: Save the report, choose an experiment, and track the result.
7. Join the community: Invite founders to share learnings, get additional intelligence credits, and access resources.

## MVP report structure

1. Executive insight: concise summary of the opportunity, audience, and most important unresolved assumption.
2. Audience map: three to five audience segments, their needs, relevant public platforms, and evidence.
3. Geographic opportunities: promising country hypotheses, local-language signals, caveats, and data needed to validate the ranking.
4. Demand and objections: recurring problems, complaints, unmet needs, alternatives, and adoption barriers.
5. Recommended GTM experiments: three concrete experiments, each with a hypothesis, audience, channel, success metrics, and decision criteria.
6. Evidence explorer: source links, dates, signal strength, confidence, and contradictory findings.

## Access, accounts, and growth loop

### Anonymous access
Allow visitors to use Wisentry without an account. Provide a limited but genuinely useful preview rather than an empty teaser.

### Registration requirements
To access the full intelligence, require:

* Name.
* Startup name.
* Email address.
* Country is optional.

Collect additional details only when they materially improve the analysis.

### Suggested access tiers

* Anonymous visitor: one limited report preview.
* Registered user: full initial report and saved startup profile.
* Community member: additional report credits, templates, founder discussions, and community resources.
* Active contributor: extra credits for verified contributions and experiment results.

### "Soft money" / referral model
The product may avoid direct payment initially and use credits, referrals, and community participation as a growth mechanism.

Potential rewards:

* Complete a verified customer discovery interview: additional credits.
* Share experiment results: credits.
* Refer a founder who registers and completes their first report: credits.
* Contribute useful, moderated market insights: community perks.

Avoid spam incentives, fabricated feedback, or low-quality referrals. Clearly explain usage limits and how credits are earned.

## Suggested technical architecture

### User experience

* Next.js and TypeScript frontend.
* Website URL input, manual startup brief, report preview, account registration, saved reports, and community entry points.

### Backend and workflow

* Python and FastAPI.
* LangGraph or a simpler explicit workflow orchestrator.
* Bounded research and analysis steps with structured outputs.
* Background workers/queue for longer research tasks and scheduled refreshes.

### Data and retrieval

* PostgreSQL for startup profiles, reports, source records, and experiment outcomes.
* pgvector where vector retrieval is useful.
* Permitted public sources, official platform APIs, search, and licensed data providers.
* Multilingual embeddings and retrieval, topic clustering, entity resolution, and deduplication.

### Evaluation and observability

* LangSmith or equivalent tracing/evaluation tooling.
* Test datasets for audience relevance, source quality, factuality, and report usefulness.
* Explicit checks for citations, contradictions, stale data, and unsupported conclusions.
* Track prediction calibration as actual outcomes accumulate.

**Architecture principle:** Store evidence as structured records, not only inside LLM conversation history. Each record should retain source, timestamp, language, relevance, and confidence.

**Data-access constraint:** Public visibility does not imply unrestricted collection or profiling rights. Respect source terms, API limits, privacy restrictions, and applicable law.

## Validation plan

Run a focused pilot with approximately 15-30 B2C founders. This is a practical discovery sample, not a statistically representative study.

Test:

* Whether founders find reports useful enough to act on.
* Whether suggested audiences and platforms match their experience.
* Whether recommendations lead to real experiments.
* Which report sections are most valuable.
* Whether users return and refer other founders.

### Metrics

* Report completion rate.
* Preview-to-signup conversion.
* Report-to-experiment rate.
* Time to first useful insight.
* Evidence relevance and source quality.
* Prediction calibration against observed outcomes.
* Referral activation and referred-user engagement.
* Repeat usage and report retention.

For adoption intelligence, log forecasts before experiments and compare them with actual outcomes. Assess calibration before presenting forecasts as reliable.

## Phased roadmap

**Phase 1: MVP, audience and market discovery**

* URL/manual onboarding.
* Audience mapping.
* Public social signal analysis.
* Country opportunity hypotheses.
* Evidence-backed reports.
* Guest preview and account creation.
* Saved startup profile.
* Referral/community credits.

**Phase 2: Differentiation, opportunity radar and GTM copilot**

* Recurring signal alerts.
* Competitor objection mining.
* Experiment planning.
* Founder feedback loop.
* Initial outcome tracking.

**Phase 3: Advanced intelligence**

* Calibrated adoption forecasts.
* Scenario comparisons.
* Cross-market knowledge graph.
* Carefully validated agent simulations.
* Forecasting models trained on real outcomes.

**Explicitly defer until the core report is validated**

* Fully autonomous campaigns.
* Automated outreach.
* Continuous monitoring at broad scale.
* Large integrations.
* Unsupported market-sizing claims.
* Complex multi-agent systems without demonstrated benefits.

## Product risks and safeguards

* False certainty: label facts, inferences, and hypotheses; display counterevidence.
* Weak social coverage: explain source limitations and avoid implying a platform is representative of an entire country.
* Simulated behavior mistaken for truth: validate predictions with actual experiments.
* Data access and privacy: use permitted sources and minimize personal data collection.
* Low-quality referral growth: reward meaningful, verified contributions and moderate community content.
* High inference cost: cache research, use tiered report depth, and run expensive tasks asynchronously.
* Hallucinated sources: verify source URLs and ensure every cited finding is supported by retrieved content.

## Strategic thesis

Wisentry should initially lead with Audience Intelligence + Evidence-Backed GTM Recommendations. These provide an understandable, actionable benefit without requiring perfect behavioral prediction from day one.

The long-term moat is not the LLM or multi-agent architecture alone. It is the combination of a legally sourced market evidence base, a continuously improved map of audiences and needs, and proprietary feedback connecting recommendations to actual startup outcomes.

The ambition is to evolve from a free startup research tool into an intelligence platform founders repeatedly use throughout their go-to-market journey.

## Research references and validation caveat

* Park, J. S., Zou, C. Q., Shaw, A., Hill, B. M., Cai, C., Morris, M. R., Willer, R., Liang, P., & Bernstein, M. S. (2024). Generative agent simulations of 1,000 people. arXiv. https://doi.org/10.48550/arXiv.2411.10109. The work grounded AI agents in interviews and survey information from 1,052 participants and compared their responses with held-out survey answers and behavioral measures. It supports research into evidence-grounded simulations but does not establish reliable startup conversion forecasting.
* Larooij, M., & Törnberg, P. (2026). Validation is the central challenge of generative social simulation: A critical review of LLMs in agent-based modeling. Artificial Intelligence Review, 59, Article 15. https://doi.org/10.1007/s10462-025-11412-6. The review examines validation practices in generative agent-based models and highlights empirical grounding, calibration, and reproducibility as important challenges.

Treat research citations as background motivation, not proof that Wisentry's specific predictions will work. Validate the product's own claims with prospective experiments and measured outcomes.

---

# Landing Page Brief: Claude Code Implementation Prompt

Use the following prompt in Claude Code to implement the Wisentry landing page in the existing repository.

Act as a senior product designer, UX researcher, and frontend engineer. Build a polished, production-quality landing page for Wisentry, an AI-powered market intelligence platform that helps B2C startup founders understand where their potential customers spend time online, what problems they discuss, which markets to explore, and what they should test next.

The goal is not merely to make the page look attractive. It should help a first-time visitor understand Wisentry within seconds, inspect what the product actually does, and feel motivated to try it.

## 1. Inspect the existing project first

* Inspect the repository structure, framework, existing routes, design system, reusable components, and styling conventions.
* Identify the current landing page and how the application flow works.
* Reuse the existing stack and components where appropriate. Do not introduce a new framework or unnecessarily replace working code.
* Identify existing API endpoints, authentication, startup input forms, and report-generation functionality.
* Connect the landing page to the actual application flow wherever possible.
* If a feature or endpoint does not exist, implement an appropriate frontend fallback without pretending the backend functionality is available.
* Preserve existing functionality and avoid unrelated refactoring.

Then implement the page, not just a design proposal.

## 2. Product positioning

Position Wisentry as an evidence-grounded AI market intelligence copilot, not another generic AI chatbot or analytics dashboard. It helps founders answer:

1. Where are my potential customers? Discover relevant online platforms, communities, countries, and languages using available evidence.
2. What do they actually need? Explore recurring problems, unmet needs, complaints, preferences, and adoption barriers in public conversations.
3. What should I do next? Identify promising audience segments and generate practical go-to-market experiments.

Distinguish observed evidence from AI-generated interpretations and hypotheses. Do not promise guaranteed market success, exact customer behavior predictions, or verified market demand without supporting data.

## 3. Visual direction

Create a modern, premium SaaS aesthetic that feels intelligent, trustworthy, and product-led:

* Deep navy or near-black background with a restrained lime-green accent.
* High-contrast typography, generous spacing, clean alignment, and a clear visual hierarchy.
* A sophisticated editorial feel combined with a useful intelligence-product interface.
* Subtle gradients, fine borders, restrained glow effects, and lightweight transitions.
* A consistent spacing scale, typography system, button styles, and border radii.
* Excellent desktop, tablet, and mobile layouts.
* Accessibility, appropriate contrast, and reduced-motion support.

Avoid generic AI templates, excessive glassmorphism, neon effects, floating blobs, decorative animations, meaningless charts, fake testimonials, fabricated statistics, unsupported performance claims, and a cryptocurrency aesthetic.

## 4. Hero section

Use this copy as the starting point:

* Eyebrow: AI MARKET INTELLIGENCE FOR FOUNDERS
* Headline: Find your next customers before you spend months chasing them.
* Supporting text: Discover where your audience gathers, what they need, and which markets are worth testing, using evidence from public conversations.

Create a prominent startup website input:

* Placeholder: `https://yourstartup.com`
* Primary CTA: Discover my audience
* Alternative: No website yet? Describe your startup instead.
* Reassurance: No account needed to start · Explore a free preview

Only show the reassurance if the actual product flow supports it. If authentication or usage limits differ, make the copy accurate.

The manual-description path should request only the information needed to begin, such as startup name (optional), industry/category, short product description, and problem being solved. Do not show a long form immediately.

Use a split layout when appropriate: left side for the message and input; right side for a realistic preview of a Wisentry intelligence report. The preview can show audience segments, relevant platforms and communities, geographic opportunities, customer pain points, evidence snippets/source links, and recommended experiments.

Do not use a generic analytics dashboard. Clearly label illustrative content as sample/demo data. Never imply the findings were actually researched for the visitor's startup if they were not.

## 5. Let visitors inspect the product before registration

Place a polished sample-report section directly below the hero. Let visitors inspect:

* Audience map: Who might need this product?
* Where they gather: Which platforms or communities contain relevant discussions?
* Problems and objections: What concerns or unmet needs appear in the available evidence?
* Market opportunities: Which markets may deserve further investigation?
* Experiments to run: What can the founder test next?

Where possible, make the report interactive. For example, clicking an audience segment can reveal its characteristics, supporting evidence, and recommended next steps.

Clearly label example findings as illustrative if they are not backed by live research. Do not invent source URLs, citations, or research results. Reuse an existing report component if available; otherwise, create a sample report component that can later connect to real data.

## 6. Interactive demo

Offer a few example startup categories:

* AI fitness coach
* Personal finance app
* AI language-learning app
* Food discovery app

Let visitors select an objective:

* Find my audience
* Compare potential markets
* Understand customer pain points
* Find promising acquisition channels

CTA: Explore an example report

If real report generation exists, connect the interaction to it. Otherwise, show a clearly labeled sample report relevant to the selected example. Do not fake a loading sequence that implies real analysis is occurring when it is not.

## 7. Explain the product in three steps

Section title: From startup idea to actionable market intelligence.

1. Tell us what you're building: Enter your website or describe your product and target problem.
2. Explore the evidence: Inspect audience signals, relevant conversations, geographic opportunities, and customer needs.
3. Decide what to test next: Use evidence-backed insights to prioritize positioning, markets, and acquisition experiments.

Use simple visuals or a cohesive product walkthrough rather than oversized generic icons.

## 8. Show practical outcomes

Include a compact use-case section demonstrating how founders can:

* Find communities where potential customers discuss their problem.
* Discover recurring customer complaints and unmet needs.
* Compare countries or audience segments worth investigating.
* Understand objections to a product or pricing proposition.
* Generate practical messaging and acquisition experiments.

Explain outcomes in plain language. Avoid unnecessary technical terms such as embeddings, vector databases, or multi-agent orchestration on the landing page.

## 9. Make trust a product feature

Show how Wisentry makes findings inspectable:

* Link to actual supporting sources when available.
* Display source dates where available.
* Separate observed signals from AI interpretations and hypotheses.
* Communicate uncertainty and missing evidence.
* Explain how publicly available information is collected and used.
* Link to the actual privacy policy and terms if they exist.

Never fabricate testimonials, customer logos, case studies, accuracy percentages, or endorsements. If genuine testimonials are unavailable, omit that section.

## 10. Page structure

Build the landing page in this order:

1. Navigation: Wisentry logo, How it works, Sample report, Community (only if implemented), and a clear primary CTA.
2. Hero: Outcome-focused headline, startup input, CTA, reassurance, and product preview.
3. Sample intelligence report: Let visitors inspect the product.
4. Three core questions: Where are my customers? What do they need? What should I test next?
5. How it works: Three short steps.
6. Use cases: Practical founder outcomes.
7. Evidence and trust: Sources, transparency, methodology, and privacy.
8. FAQ: Explain how Wisentry works, what data it uses, how reliable insights are, and what the free preview includes. Do not claim capabilities that are not implemented.
9. Final CTA: Invite visitors to start discovering their audience.
10. Footer: Relevant navigation, contact, privacy, and terms links where available.

Keep the page concise. Do not make every section equally prominent.

## 11. Conversion and UX requirements

* Make the main value proposition understandable within a few seconds.
* Keep one dominant primary CTA.
* Make the startup input immediately visible.
* Minimize friction before visitors experience value.
* Use specific CTA labels rather than vague labels such as "Explore" or "Learn more."
* Make mobile inputs and buttons easy to use.
* Use inline validation and helpful error states.
* Provide clear feedback when submitting a startup.
* Handle loading, errors, empty states, and backend failures honestly.
* Do not require registration before a free preview if the current architecture supports preview access.
* Avoid intrusive popups and autoplaying animations.
* Ensure keyboard accessibility, semantic HTML, meaningful labels, and appropriate focus states.

## 12. Technical implementation

* Follow the project's existing framework, conventions, and dependencies.
* Build reusable components for the hero, startup input, sample report, evidence items, steps, FAQ, and CTA.
* Keep the design system consistent.
* Use responsive layouts and optimize images, fonts, and assets.
* Avoid unnecessary dependencies and excessive client-side JavaScript.
* Add page metadata, a descriptive title, meta description, and social-sharing metadata.
* Preserve existing routes and connect CTA actions to the correct application routes or API endpoints.
* Do not hardcode secrets or expose API keys.
* If analytics already exists, instrument the main funnel using the existing setup. Otherwise, prepare for future event tracking without introducing an unnecessary analytics service.

Useful events, if analytics is available: `hero_cta_clicked`, `startup_input_submitted`, `manual_description_selected`, `sample_report_opened`, `report_preview_completed`, and `signup_started`.

Measure meaningful progress through the funnel, not just clicks.

## 13. Acceptance criteria

Before finishing, verify that:

* The landing page is implemented in the existing codebase.
* The hero immediately communicates Wisentry's value.
* Visitors can enter a website or choose the manual-description path.
* The primary CTA leads to a valid existing flow or a clearly handled fallback.
* The sample report is inspectable and does not misrepresent demo data as real research.
* Mobile layouts work correctly.
* Buttons, links, forms, and navigation actually work.
* Loading, validation, error, and empty states are handled.
* Accessibility and basic SEO are covered.
* Existing application functionality remains intact.
* No unsupported statistics, fabricated testimonials, or fake evidence have been added.

Run the relevant checks, tests, and build commands. Fix issues caused by your changes.

At the end, provide a concise summary of what you implemented, the files changed, the routes and backend integrations used, and anything that still requires backend work.

Prioritize a compelling, inspectable product experience over decorative effects. A founder should leave the first screen thinking: "I can enter my startup and see something useful right now."

Implementation reminder: Inspect the current codebase before changing anything. Connect the page to the real backend instead of creating a beautiful page whose buttons do not work.

## Landing page research principles

Use these as design rationale, not as guarantees of conversion:

* First impressions and visual complexity: Tuch et al. (2012), The role of visual complexity and prototypicality regarding first impression of websites. [DOI](https://doi.org/10.1016/j.ijhcs.2012.06.003). The studies examined how visual complexity and familiarity affect aesthetic judgments.
* First impressions: Bargas-Avila, Users love simple and familiar designs: Why websites need to make a great first impression (Google Research, 2012). [Read](https://research.google/blog/users-love-simple-and-familiar-designs-why-websites-need-to-make-a-great-first-impression/?hl=fa).
* Web credibility: Fogg, Stanford Guidelines for Web Credibility (2002). Emphasizes verifiable information, real organization/contact details, expertise, usability, and professional presentation. [Read](https://credibility.stanford.edu/guidelines/).
* Clear value proposition: Nielsen Norman Group, How Long Do Users Stay on Web Pages? (2011). Supports communicating value quickly because many users leave pages early. [Read](https://www.nngroup.com/articles/how-long-do-users-stay-on-web-pages/).
* Progressive disclosure: Nielsen Norman Group, Progressive Disclosure (2006). Show the most important choices first and defer secondary complexity. [Read](https://www.nngroup.com/articles/progressive-disclosure/).
* Homepage usability: Baymard Institute, [Homepage and Category Usability research](https://baymard.com/research/homepage-and-category-usability). Its findings are largely based on e-commerce testing, so apply them to SaaS thoughtfully rather than treating them as direct SaaS conversion evidence.

## Success metrics to track

* Hero CTA click-through rate.
* Startup input submission rate.
* Successful analysis/report completion.
* Sample report inspection.
* Preview-to-account conversion.
* Report-to-experiment rate.
* Repeat usage and referral activation.

Do not optimize clicks alone; prioritize whether founders reach useful insights and take action.
