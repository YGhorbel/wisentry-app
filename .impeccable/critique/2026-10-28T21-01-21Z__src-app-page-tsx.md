---
target: landing page
total_score: 22
max_score: 32
na_heuristics: 7,10
p0_count: 0
p1_count: 2
target_identity: "file:/home/yassinegprd/wisentry/wisentry-app/src/app/page.tsx"
target_fingerprint: "sha256:a39d89ad51985dea17fd81c077770f2da39a6520938e8105993c5dd5ad9945cf"
target_path: /home/yassinegprd/wisentry/wisentry-app/src/app/page.tsx
timestamp: 2026-10-28T21-01-21Z
slug: src-app-page-tsx
---
Method: dual-agent (A: ad37d8dc931960f1f · B: ab98dc3c0915b22c9)

Score 22/32 (69%, Acceptable). Heuristics 7 and 10 n/a (Persuade surface).
Scores: 1:2, 2:3, 3:3, 4:2, 5:3, 6:3, 8:3, 9:3.

Priority issues
- [P1] Hero overpromises ("in one click") and shows no product; restore spec H1, add evidence card. /impeccable shape, clarify
- [P1] Example picker is ~1,100px from the report it changes; move it adjacent. /impeccable layout
- [P2] CTAs dead-end (Get started and Book a demo scroll in-page; no waitlist). /impeccable clarify, onboard
- [P2] Lime rule broken (azure FinalCta, light-section highlighter); rotor gradient and dark-glow on .lp-panel. /impeccable colorize, quieter
- [P3] Dense report, ~14 [SAMPLE] placeholders, 3 stragglers, empty FAQ/FinalCta halves. /impeccable distill, layout

Detector: CLI 1 finding (gradient-text, landing.css:298). Overlay: nested-cards 9 (FAQ details likely false positives), gradient-text 5, hard-offset-shadow 6, dark-glow 1, straggler 3.
