# Web quality audit

Audit run with the `web-quality-skills` set (accessibility, best-practices, core-web-vitals, performance, seo, web-quality-audit) installed in `.claude/skills/`, plus Vercel's `react-best-practices`. Lighthouse 12, mobile emulation, production build (`next start`).

## Results

| Page | Performance | Accessibility | Best practices | SEO |
|---|---|---|---|---|
| `/` | 72–92 (median ~84) | 92 → 96 after fix | 100 | 100 |
| `/faqs` | 94 | 96 | 100 | 100 |
| `/guides` | 93 | 96 | 100 | 100 |
| `/blog` | 95 | 96 | 100 | 100 |

CLS is 0 on every page. Single runs on the home page vary by 10–15 points, so compare medians of 5+ runs.

## Fixed

- **Accessibility:** `aria-label` on `<mark>` is not allowed (`aria-prohibited-attr`). `Highlight` in `Sources.tsx` now uses a screen-reader-only copy of the word.
- **SEO:** added `src/app/robots.ts` and `src/app/sitemap.ts` (guides, blog, use cases and the index pages; the parked `/features` is left out). Set `NEXT_PUBLIC_SITE_URL` in production so URLs use the real domain.

## Not fixed

- **Colour contrast (a11y 96):** a few 6–9px texts fail, apparently inside the scaled phone mock. Left alone because the phone placement is intentional.
- **`npm run lint` noise:** eslint also scans the local `.venv` (webapp-testing skill) and reports thousands of problems. `src` and `tests` are clean. Fix is `.venv/**` in the `globalIgnores` of `eslint.config.mjs` (a config-protection hook blocked that edit).

## Considering a design change: home page speed

Tracked in issue #22.

The home page LCP is 3.2–3.7s (target < 2.5s) and its score is the lowest. The cause is browser layout work, not JavaScript size: ~1.3s Style & Layout on a 3,233-element DOM. The decorative hero grid (`HeroBoxes`, 936 cells) is about 30% of that DOM and measures every cell at startup. About 90KB of unused JavaScript is a smaller, secondary factor.

Tried and reverted:

| Change | Result |
|---|---|
| Start the grid animation at idle time | No improvement in a 3-run comparison |
| `content-visibility: auto` on the two long below-fold sections | Median ~84 → ~91, but CLS 0 → 0.08–0.11 (poor is 0.1), because placeholder heights differ on mobile |

Options, least to most visible: fewer or larger cells; draw the static grid as a CSS/SVG pattern and animate only the worm cells (needs a replacement for the text-avoidance measurement); drop the grid on small screens.
