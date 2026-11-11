# Real-site fixtures (brick 2 eval)

Public B2C marketing homepages used to measure `briefFromSite`. Page text is third-party content, so it never enters git.

| Path | In git? | What |
|---|---|---|
| `manifest.json` | yes | The site list (id, niche, URL, tags, owner) and, after a snapshot run, `fetchedAt`, `contentHash`, `status`, `finalUrl` |
| `expected.values.json` | yes | Hand-written expected Brief **values only**: no quotes, no page text |
| `snapshots/<id>.json` | **no** | Raw HTML as fetched (capped 1 MB) plus fetch metadata |
| `expected/<id>.json` | **no** | Expected Briefs with the supporting quotes |

## Refresh the snapshots
`npm run snapshot:sites` (optionally `-- --only duolingo`). Plain HTTP, one site every 3 seconds, `robots.txt` obeyed, descriptive User-Agent, same SSRF guard as production. A site that cannot be fetched is recorded in the manifest with its reason and is excluded from accuracy.

## Run the eval
`npm run eval:brief` (local only; spends model tokens). It **exits with an error if `snapshots/` has no usable pages**: run the snapshot step first.

## Rules
- Only public marketing homepages. Never log in, never scrape platforms that restrict it (rule R5).
- Founder-owned sites are tagged `owner: "founder"`; their expected Briefs are written by the founder.
- Expected Briefs for the other sites are written by Claude from the saved snapshot, not from extractor output, and are spot-checked by the founder.
