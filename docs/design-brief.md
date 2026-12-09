# Wisentry design brief (source: brand/tokens.css; do not re-read the brand book)

## Colours (exact hex)
- Azure #0A6CFF primary (fills, buttons; white text 4.6:1). Link on light #0B5FE8. Hover #0747B8. Heading ink #00297A.
- Night #06122E darkest surface; Ink #0C1E4A raised dark; Ice #BCD6FF soft text on dark; Azure-bright #5AA2FF on dark.
- Page #F8FBFF, Mist #EEF5FF alt section, White #FFF, body text #07122B, muted #4A5878, border #D9E6FA, dark border #1E3A78.
- Signal Lime #B6F23A ONLY on Night/Ink. Never on azure (3.4:1) or light. Lime text on light = #3F6B00. One lime accent moment per view.
- Rose #F43F5E for badges/graphics. Status: success #047857, warning #B45309, danger #DC2626.
- Chart (light/dark): azure #0A6CFF/#5AA2FF, violet #7C3AED/#A78BFA, pink #DB2777/#F472B6, amber #D97706/#FBBF24, emerald #059669/#34D399, orange #EA580C/#FB923C, cyan #0891B2/#22D3EE, lime #65A30D/#BEF264.
- Gradient signal: 135deg #0A6CFF 0%, #7C3AED 55%, #DB2777 100% (hero accents, big numbers only).

## Type
- Display: Space Grotesk (headings). Body: Inter. Mono: JetBrains Mono. Load via next/font.
- App (Studio, My board, onboarding, sign-in): Geist for UI and headings, Geist Mono for mono. Loaded via next/font on the app layouts only (`src/app/app-fonts.ts`). The landing and content pages keep the fonts above.
- Scale: xs12 sm14 base16 lg18 xl20 2xl24 3xl32 4xl44 5xl60 6xl80 (px).

## Shape and space
- 4px grid: 4 8 12 16 24 32 48 64 96 128. Radius sm8 md12 lg20 pill999.
- Shadows: sm 0 1px 2px rgba(6,18,46,.08); md 0 8px 24px rgba(10,108,255,.16); lg 0 24px 64px rgba(10,108,255,.26).
- Container 1200px, text column 680px. Motion ease cubic-bezier(.2,.7,.2,1), 120/240/480ms; respect reduced motion.
- Focus: 3px outline azure (lime on dark), offset 3px.

## Style
- Vibrant block-based, flat bold colour blocks (azure, night, mist, white) alternating by section; big Space Grotesk headlines; SVG icons only (no emoji); mobile-first; cursor-pointer on clickables.
- Dark sections use Night background, white text, Ice muted text, lime as the single accent.

## Logo rules
- Use files in public/brand/ only: wisentry-logo-azure.svg (light bg), wisentry-logo-white.svg (azure/night bg), wisentry-logo-black.svg, wordmark-/symbol- variants, favicon.*, og-image.png.
- Never redraw, recolour, stretch, add effects or put azure logo on azure. Min clear space = symbol height/2.

## Voice
- Brand name is Wisentry. The old name (Revnu) must not appear anywhere. Direct, plain, confident; no hype.
- Never invent claims, numbers, customers, logos or testimonials. Unknown facts: show a visible placeholder like [PLACEHOLDER: stat to confirm].

## Contrast
- Body text 4.5:1 min, large text 3:1. Text on azure = white only. Text on Night = white/Ice/lime. Muted text on light = #4A5878.
- One H1 per page, logical heading order, alt text on images, visible focus, no horizontal scroll at 375px.

## Product truth (from the founder, overrides resources/ copy)
- resources/ (Revnu) is a COMPETITOR used for inspiration of structure and tone only. Wisentry does NOT run outreach, ads, SEO or send email for you. Do not copy Revnu's product claims, pricing ($99), plans, founders or features.
- Wisentry MVP: an intelligence platform for B2C startups, part of go-to-market. It tells a founder WHERE their users are (social platforms they are heavily on, and countries), from social media conversations and interactions, and how prospective users are likely to REACT to the product, based on behavioural adoption patterns.
- Flow: enter your website URL (AI reads the site to understand what you build) OR, with no site yet, describe it manually: startup name (optional), industry, what you are building, the problem you solve.
- No account needed to start: a free instant preview gives very limited intelligence. Create an account for the full report: name, startup name, email required; country optional.
- Business model: free to use; no money asked. "Soft payment" = refer others and join the community to unlock more free usage, resources and perks. Do not state prices.
- Goal: build a founder community around the intelligence tool. Never invent stats, accuracy claims, data sources, customers or testimonials; mark [PLACEHOLDER].

## Landing page spec v2 (latest from founder; supersedes earlier home positioning)
- Position: evidence-grounded AI market intelligence copilot for B2C founders: (1) where are my customers (platforms, communities, countries, languages), (2) what do they need (problems, objections, unmet needs), (3) what to test next (segments, GTM experiments). Not a chatbot or generic analytics dashboard. Never promise guaranteed success or exact behaviour predictions.
- Hero: eyebrow 'AI MARKET INTELLIGENCE FOR FOUNDERS'; H1 'Find your next customers before you spend months chasing them.'; sub 'Discover where your audience gathers, what they need, and which markets are worth testing, using evidence from public conversations.'; input placeholder https://yourstartup.com; CTA 'Discover my audience'; secondary 'No website yet? Describe your startup instead.' (manual: name optional, industry, short description, problem; minimal). Right side: realistic SAMPLE intelligence report preview. Reassurance 'No account needed to start' only if true; no backend exists yet, so say the preview is not live yet where relevant.
- Order: nav (logo, How it works, Sample report, CTA; NO Community link) > hero > interactive sample report (example startup; tabs: Audience map, Where they gather, Problems and objections, Market opportunities, Experiments; click a segment to see traits, evidence, next steps) > example-category demo (AI fitness coach, Personal finance app, AI language-learning app, Food discovery app; objectives: Find my audience, Compare potential markets, Understand customer pain points, Find promising acquisition channels; CTA 'Explore an example report'; no fake loading) > 3 questions > 3 steps ('From startup idea to actionable market intelligence') > use cases > evidence and trust (observed signal vs AI interpretation vs hypothesis, uncertainty, source dates, public-data note; only link privacy/terms if they exist) > FAQ > final CTA > footer.
- All sample data labelled SAMPLE/illustrative. No invented URLs, citations, stats, testimonials, logos. Omit testimonial section. Premium editorial SaaS look on Night with restrained lime; no blobs, glassmorphism, fake dashboards or chart filler.
