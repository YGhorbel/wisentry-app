---
target: landing page
total_score: 18
max_score: 32
na_heuristics: 7,10
p0_count: 2
p1_count: 2
target_identity: "file:/home/yassinegprd/wisentry/wisentry-app/src/components/landing/src/app/page.tsx"
timestamp: 2026-10-30T00-42-37Z
slug: src-app-page-tsx
---
Method: dual-agent (A: design review sub-agent · B: detector sub-agent)
Context: owner-confirmed intentional choices not scored: +67 row and footer placeholders, "Soon" nav items, dropped sample report, final-CTA phone overlap, scroll fade-out, emoji in mocked chats.

## Design Health Score
| # | Heuristic | Score | Key Issue |
|---|---|---|---|
| 1 | Visibility of System Status | 2 | Nothing says not live; 4 Start now links silently scroll to #sources |
| 2 | Match System / Real World | 3 | Founder language good; "Sources" nav opens Blog/Guides |
| 3 | User Control and Freedom | 2 | Nav parents don't navigate on desktop; carousel/marquee can't be paused by touch/keyboard |
| 4 | Consistency and Standards | 2 | 3 Solutions items → same anchor; Start now vs Join them; pale lime highlight on Mist |
| 5 | Error Prevention | 2 | Final CTA loops back up to #sources; Discord falls back to discord.com |
| 6 | Recognition Rather Than Recall | 3 | 4 of 6 nav destinations inert |
| 7 | Flexibility and Efficiency | n/a | single-scroll marketing page |
| 8 | Aesthetic and Minimalist Design | 2 | ~1,866px feed wall, 9–12px illustration text, many concurrent animations |
| 9 | Error Recovery | 2 | no honest not-live / early-access state after Start now |
| 10 | Help and Documentation | n/a | landing page; FAQ is a known Soon |
| Total | | 18/32 | Acceptable (56%) |

## Design Specificity Verdict
LLM: partly authored. PlatformFeed, HearBoard (Pricey/Unsure/Cheaper), skincare thread in Jobs are Wisentry-specific; hero rotor + Discord pill, beam hub, avatar row, blue slab + phone are interchangeable. The evidence model (source, date, observed vs inferred) never appears as UI.
Detector: exit 2, 4 CLI findings: side-tab jobs.css:49 (Reddit mimicry, intentional); bounce-easing landing.css:358, :400, :401 (real). Browser overlay 72 hits, almost all inside mocked feed/chat: nested-cards ~37 (.pf-card mock UI, false positive), low-contrast 20 (.pf-av avatar initials 1.6–3.4:1, green #1fa855 3.1:1, #8a8a8e 3.4:1, white on #0088ff 3.5:1), gray-on-color 5 (.pf-av), undersized text 3 (9.67px in phone mock), hard-offset-shadow 2 (.lp-btn, deliberate button style), ai-color-palette 4 (brand gradient, false positive), tight-leading 1. No horizontal scroll at 375 (overflow seen only from overlay labels).

## Priority Issues
- [P0] Copy implies capabilities Wisentry doesn't have: NextStepChat "When should I post it?" / "I will post it then…" (outreach), FeedAgents "Scout"/"Analyst" (agents are roadmap), hero "in one click", tagline "Instantly know when someone talks about you". → clarify
- [P0] Sample content not visibly labelled: feed wall, Jobs notifications, HearBoard, NextStepChat, persona stack have no visible SAMPLE tag (only phone "Sample · 9:41" at ~9.7px). → harden
- [P1] Every conversion CTA dead-ends at #sources (4× Start now, Join them); no reassurance at the final CTA. → onboard
- [P1] Evidence promise never shown: no source/date/confidence chip anywhere. → shape
- [P2] Illustration text 9–12px and dense concurrent motion; mock avatar contrast 1.6–3.4:1; no pause control (WCAG 2.2.2). → distill, typeset, quieter

## Persona Red Flags
Jordan: "in one click" with no input; Sources opens blogs; Personas says "pick" with nothing to pick.
Riley: nav parents don't navigate; 4/6 nav inert; marquee/carousel unpausable.
Casey: ~6,800px at 375; unreadable feed wall; Jobs cards half-empty mid-animation; CTA scrolls back up.
Credibility founder: agent that "will post it"; unlabelled realistic posts with engagement counts; no evidence model.

## Minor Observations
Known placeholders not scored. "Wisentry is your solution" is hype; pale-lime #DDF3A8 highlights on Mist; wordmark inline as a word; "Sources" means two things; Jobs bodies empty; single "WHO IT'S FOR" eyebrow; hero rotor uses 4 colours.

## Questions to Consider
- If the evidence trail is the moat, why does no pixel show a source, date or "insufficient evidence"?
- Would "Join early access" convert better than "Start now" because it's true?
- What if the whole page followed Maya's skincare thread instead of five different startups?
