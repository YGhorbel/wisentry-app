# Guides: card cover system (v1)

Covers sit at the top of each card on `/guides`. Direction picked with `creative-direction`: Conversational tone, Polished Standard aesthetic, Companion relationship, Functional ambition. Mocks were reviewed and approved before this was built.

## Rule

- **Pillar guides get a dark cover** (Night background, Signal Lime marker). **Cluster guides get a light cover** (Mist background, azure marker). Readers can spot the pillar in the grid without a label.
- Tone comes from the `role` front matter field (`pillar`, otherwise cluster). The artwork comes from the `cover` field.
- A missing or unknown `cover` falls back to a plain path-and-marker cover, so adding a guide never breaks the build.

## Every cover shares

- 3:2 frame (300x200 viewBox), flat geometric shapes, no text.
- One idea per cover, plus the signature: **a path with a marker at the end** (the Companion cue).
- Palette tokens only (Mist, Ice, azure, azure-bright, Ink, Night, border-dark). Lime only on dark covers.
- No numbers, fake charts, real logos or faces.
- Hidden from screen readers: the card title carries the meaning.

## Marker meaning (must be consistent)

| Marker | Meaning |
|---|---|
| Tick | Validated or confirmed |
| Pause bars | Insufficient evidence |
| Plain dot | In progress, or the guide is about finding, not confirming |

## Motifs

| `cover` key | Guide | Idea | Marker |
|---|---|---|---|
| `ladder` | Validate demand (pillar) | Rising staircase of checks | Tick |
| `signal` | Signal vs noise | Scatter resolving into a grid | Tick |
| `objections` | Mining customer objections | Hurdles on the path | Dot |
| `early-demand` | Where early demand shows up | One open cluster, one hidden | Dot |
| `path` (fallback) | Any guide without art | A plain path | Dot |

Planned, not yet drawn: synthetic users (identical ticked figures, one different), where customers gather (circles joined by a path), competitor complaints (a gap between two shapes), confirming with real people (two speech shapes), insufficient evidence (path stops at a dashed gap, pause marker), signal to experiment (path ending in one small step), reading a report (stacked sheets). Add a key in `GuideCover.tsx` when each guide is written.

## Approving a new cover

1. The topic is clear in about a second.
2. The path and marker are present.
3. Tokens only; no numbers or fake data.
4. Marker meaning matches the table.
5. Pillar is dark, cluster is light.
6. Shapes that carry meaning keep 3:1 contrast against the background; soft fills are decorative.
7. Holds up at 375px with no horizontal scroll.

## Not covered yet

Post-header cover, social share image (1200x630) and in-article diagrams. Open question: whether the article page should repeat the cover.
