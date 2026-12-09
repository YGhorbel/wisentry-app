# Ad-library adapters (queue 6, founder decision 2026-11-19)

Goal: the structure to read competitor ads from official ad-library routes only (#178, #226): one adapter interface, three adapters (Google Ads Transparency Center, Meta Ad Library API, Microsoft Ads Library), one normalised ad record and a pure function that turns records into "competitor ads: hooks, offers, how long they run" items. TikTok is later.

Limits: no live call anywhere (no default transport is wired, the Microsoft probe stays out), no model, no migration, no new table, no UI, no class-pack change, no change to the R5 host list. Commercial data is EU/EEA only (#178).

## Record and interface (`agents/src/adlib/types.ts`)
- `AdRecord`: library, adId, advertiser, hook (headline or opening line, may be null), offer (may be null), firstSeen, lastSeen (YYYY-MM-DD), stillRunning, runDays (inclusive), region (EEA country codes, at least one), sourceUrl (https, on the library's own host, never a URL that carries a token).
- `AdQuery` (zod, the boundary): advertiser search text, EEA regions only, optional fromDate. A non-EEA region is refused before any call.
- `AdLibraryAdapter`: `id` (`adlib:<library>`), `library`, `search(q, opts)` returning `{ ads, counts }`. Counts are numbers only (records dropped for no EEA region, bad dates, bad shape).

## Adapters
- Microsoft (`adlib/microsoft.ts`): public REST API, `Ads` list then one `Ads/{id}?$expand=AdDetails` call per ad (AdDetails is single-ad only), throttled, capped. Title to hook, Description to offer, AdDetails Start/End dates to run length. Field names from #226; not checked against a live response.
- Meta (`adlib/meta.ts`): Graph API `ads_archive`. Pure request builder and pure `ArchivedAd` mapper, tested on fixtures. The adapter refuses without `META_AD_LIBRARY_TOKEN`, and refuses with it too, because `graph.facebook.com` is on the R5 host list: an official-API exception is a founder decision. The token goes in a header, never a URL; `ad_snapshot_url` carries the token, so the source URL is the public library link built from the ad id.
- Google (`adlib/google.ts`): BigQuery public dataset `google_ads_transparency_center.creative_stats` (route quoted only, schema not verified). Parameterised SQL, injected query runner, paid (quoted through `pay` before the query). The table has no creative text, so hook and offer are null.

## Registry (`agents/src/registry/adlib.ts`)
One `source` entry per adapter, terms `internal_test_only`, classes `all`, enabled only when `ADLIB_LIVE_WIRED` (false) and the adapter is configured. The coverage test scans `): AdLibraryAdapter {` as it does `SourceAdapter`.

## Items (`agents/src/adlib/items.ts`)
`competitorAdItems(records, opts)`: groups by competitor (optional competitor list), top hooks and offers as short phrases with counts (never full ad text), longest and median run length labelled Hypothesis, libraries, regions, up to 5 evidence links, and `sufficient` false below the minimum ad count. Not wired into the UI, monitor or digest.

## Steps (test first)
1. Types and the EEA boundary. Tests: `agents/tests/adlib-types.test.ts`.
2. Microsoft adapter. Tests: `agents/tests/adlib-microsoft.test.ts`.
3. Meta stub. Tests: `agents/tests/adlib-meta.test.ts`.
4. Google adapter. Tests: `agents/tests/adlib-google.test.ts`.
5. Registry entries and coverage scan. Tests: `agents/tests/adlib-registry.test.ts`, `agents/tests/registry-coverage.test.ts`.
6. Items. Tests: `agents/tests/adlib-items.test.ts`.

## Open
- Founder: an R5 exception for the official Meta Graph API host, Meta identity check and token, Meta API terms read.
- Founder: the Google BigQuery schema, terms and cost read in a signed-in browser before any query.
- The Microsoft probe (one live call to confirm the response shape) is a separate approved step.
- Feeding items to J monitoring (`market_events`), the ledger and the K digest is later; ad text must pass `admitEvidence` and the injection scan there.
