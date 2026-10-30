---
target: landing page
total_score: 13
max_score: 32
na_heuristics: 7,10
p0_count: 2
p1_count: 2
target_identity: "file:/home/yassinegprd/wisentry/wisentry-app/src/app/page.tsx"
target_fingerprint: "sha256:2f4f1b57263ecf3d4edadb5e0871388c57f6d281119af5269ef016a9ecd32ee4"
target_path: /home/yassinegprd/wisentry/wisentry-app/src/app/page.tsx
timestamp: 2026-10-30T00-20-08Z
slug: src-app-page-tsx
---
Method: dual-agent (A: design review sub-agent · B: detector sub-agent)

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 1 | Nothing says the product isn't live; every "Start now" silently jumps to #sources |
| 2 | Match System / Real World | 2 | Good founder voice; nav "Sources" = Blog/Guides/Use Cases clashes with the #sources platforms section |
| 3 | User Control and Freedom | 2 | Blog, Guides, Use Cases, FAQ and most footer links 404 |
| 4 | Consistency and Standards | 1 | 3 Solutions items → same anchor; lime button on Mist; 3 different CTA labels; emoji vs SVG-only rule |
| 5 | Error Prevention | 1 | Footer links Pricing/Testimonials/Privacy/Terms (forbidden by PRODUCT.md); social links href="#" |
| 6 | Recognition Rather Than Recall | 2 | Jobs cards have empty bodies; illustrations must explain themselves |
| 7 | Flexibility and Efficiency | n/a | Single-page marketing surface |
| 8 | Aesthetic and Minimalist Design | 2 | Polished, but beams, marquees, rotor, persona loop and blur reveals all move at once; ~7,100px at 375px |
| 9 | Error Recovery | 2 | No form states; 404 dead ends with no recovery |
| 10 | Help and Documentation | n/a | FAQ not built; landing page |
| **Total** | | **13/32** | **Poor (41%)** |

## Design Specificity Verdict
LLM: mostly category-interchangeable with one authored moment. PlatformFeed (native-styled sample posts + SCOUT/ANALYST/TESTER agents) is product-specific. Hero rotor + Discord pill, logo-orbit hub with beams, 3-card bento, persona stack with "+67 using", blue slab + iPhone mock, 4-column footer are template. The real differentiator (inspectable evidence: observed vs inferred vs hypothesised, source/date, confidence) never appears visually. Sample report and category picker from spec v2 are not mounted (page = Hero, Sources, Jobs, Personas, FinalCta).
Detector: exit 2, 4 CLI findings: side-tab jobs.css:47 (Reddit orange spine, intentional mimicry); bounce-easing landing.css:358, :400, :401 (real overshoot curves). Browser overlay: overused-font Inter 83% (brand choice, false positive); ai-color-palette violet (brand gradient, mostly false positive, but footer rainbow bar landing.css:320 and .lp-copy violet :324 use it outside "hero/big numbers only"); skipped-heading h2→h4 in PlatformFeed.tsx:70/:115 and HearBoard.tsx:76 (real a11y issue). No horizontal scroll at 375px.

## Priority Issues
- [P0] Fabricated social proof and dead/forbidden links: "+67" (Personas.tsx:57), footer Pricing/Testimonials/Privacy/Terms/About (LandingFooter.tsx:15-25), social href="#", nav Blog/Guides/Use Cases/FAQ 404. Fix: remove +67, cut footer to real targets, hide dropdown/FAQ until pages exist. → harden
- [P0] Sample report + category demo missing; Personas copy promises a picker that isn't there. Fix: restore labelled SAMPLE report after Sources with observed/interpretation/hypothesis chips, source + date, an insufficient-evidence example. → shape
- [P1] CTAs imply a live product: "Start now" ×4 and "Join them" → #sources; "in one click" (h1), "Instantly know…" (pf-tagline). Fix: one label, honest destination, "not live yet" microcopy. → clarify
- [P1] Brand-rule breaches: lime "Join them" on Mist (Personas.tsx:61), emoji 😩/👀, persona cards + feed lack visible SAMPLE label. → polish
- [P2] Composition: reveal gaps (~1 viewport blank before Personas), PhoneMock covers FinalCta h2 at 1024px, Jobs h2 below its cards, h3 tagline outranks h2s, Maya card clipped at 375px. → layout

## Persona Red Flags
Jordan: no output to see; Solutions items all go to one place; "Sources" means two things; empty Jobs bodies.
Riley: every route 404s; social #; footer anchors #features/#pricing/#testimonials don't exist; dropdowns lack aria-expanded; PhoneMock covers h2.
Casey: ~7,100px of decoration first; rotor word changes every 2.4s; persona cards clipped; Start now scrolls back up.
Pre-launch founder: "+67 using" reads fake; Pricing/Privacy 404 read unfinished; no sample report to judge quality; Discord pill before the h1.

## Minor Observations
pf-tagline h3 muddles outline; Sources h2 tabIndex=-1; single "WHO IT'S FOR" eyebrow; inline wordmark images mid-sentence; SourcesHub lists WhatsApp/Slack/Telegram (private channels vs "public conversations"); SourcesHub aria-label claims Wisentry "reads" 12 platforms; footer blur reveal; bounce easing on hero pop/hub nodes; spec CTAs (Get started/Book a demo) commented out.

## Questions to Consider
- One finding with source, date and confidence vs an animated wall of posts: which sells "evidence-grounded"?
- What if pre-launch were the hook (build in the open, real sample report, join Discord to shape it)?
- What if the hub and persona stack gave their space to one tab of the sample report?
