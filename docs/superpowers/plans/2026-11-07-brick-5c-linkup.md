# Brick 5c part 1: Linkup live source, company enrichment, one capped live run — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (native, recommended) or superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax. After approval this file is copied to `docs/superpowers/plans/2026-11-07-brick-5c-linkup.md` (first commit).

**Goal:** A source-agnostic Linkup adapter for the Listener (search plus fetch, restricted to a committed domain allow-list), a company-level enrichment service for the Brief's competitors that writes only quote-verified facts to the ledger, dollar ceilings enforced before every paid call, and one capped live run on 4 niche Briefs.

**Architecture:** One `linkupClient` owns the key, the fixed host `https://api.linkup.so/v1/`, the rate limiter and the error mapping. The Listener gets one `linkupAdapter` per domain type (ids `linkup:forum`, `linkup:community`, `linkup:review`, `linkup:news`), so the existing loop (adapters × queries), job keys and counters split by type with no new loop. Enrichment (`agents/src/enrich/`) uses the same client, a no-tool cheap-tier extractor and the existing quote check. Every paid HTTP call is priced and quoted through the run budget before it is sent.

**Tech stack:** `@mastra/core` 1.82.0 (Agent with `structuredOutput`), zod 4, vitest. No new dependencies (global `fetch`).

**Spec:** the founder's brick 5c part 1 message (2026-11-07); `docs/agents-system/04-build-order.md` 3 (brick 5), 3.1 rung 4, 3.2, 3.3, 8, 12 (findings 58, 59); `01-architecture.md` 2, 5, 6.5 (allow-list, R5); `02-agent-design.md` 5.4, S15, S16, P13, 5.5; `docs/superpowers/plans/2026-11-07-brick-5-listener.md`; `linkup-source-test` skill and references.

## Context

Brick 5 (5a, 5b) proved the Listener on replay data only. Finding 59 left the Linkup adapter, dollar pricing and live runs for 5c. This part adds rung 4 of the ladder (04 3.1): small capped Linkup runs, widened from Reddit to any useful public source on an allow-list, plus competitor facts the Verifier and insight modes can cite. It is internal testing: Linkup's terms (flag 2a) and every site's terms stay open.

## Step 0 (after approval, before any code)

```bash
git switch -c feat/brick-5c-linkup feat/brick-6-insights
```
No push, no PR, no merge to main without your OK.

## Linkup API, checked today against docs.linkup.so (llms.txt, search/fetch reference, errors, rate limits, pricing, openapi.json)

| Item | Current docs | Consequence |
|---|---|---|
| Host, auth | `https://api.linkup.so`, `Authorization: Bearer <key>` | Fixed in code; key only from `LINKUP_API_KEY` |
| Search | `q`, `depth` (`flash` alpha, `fast`, `standard`, `deep`), `outputType`, `includeDomains` (max 100), `excludeDomains`, `fromDate`/`toDate` (`YYYY-MM-DD`), `maxResults`; **no pagination** | Page 0 only (`hasMore: false`); we cap our own lists at 50 as you asked |
| Search result | `type`, `name`, `url`, `content`, `favicon`; **no date field** | Age before fetch comes only from absolute dates in the snippet, else the Reddit id estimate, else unknown |
| Fetch | `url`, `mode` (`standard` default, `pro`), `renderJs`, `includeRawContent`, `extractImages`, `schema`, `instructions`; response `markdown` (no title, no date) | Title from the search hit; age from page text (existing parser) |
| Errors | `{statusCode, error:{code,message,details}}`; 400, 401, 402, 403, 409, 429, 500, 504; "no result" is a 400; **errors are not billed**; 429 means both "too many requests" and "out of credit" | Mapping below; our spend figure is an upper bound |
| Rate limit | 10 per second per organisation, no `Retry-After` | Client spaces calls at 125 ms (8 per second) |
| Idempotency | **None** (no header in auth, errors, rate-limit, search, fetch pages or the OpenAPI file) | We rely on the run key, the job key and the known-thread check; 04 3.2 is corrected |
| Prices | search fast/standard/flash `searchResults` $0.005, answer/structured $0.006, deep $0.05 / $0.055; fetch standard $0.001, standard+JS $0.005, pro $0.005, pro+JS $0.01, schema +$0.001 | Default price table (env-overridable) |

Error mapping (one table, `client.ts`): 401 `auth`; 402 `payment`; 403 `blocked`; 429 `blocked`, and 3 consecutive 429s become `payment` (stops the run: credit may be gone, so we stop paying); 404 `not_found`; 400 with a no-result code or message: search returns no hits, fetch is `not_found`; other 400 and 409 `bad_request` (new kind, counted as a failed query or fetch, never retried); 5xx, network errors and our timeouts (search 30 s, fetch 60 s) `transient`.

## Decisions for you at review (defaults shown; reject any)

1. **Domain allow-list** (below): approve, cut or add entries. All start `internal_test_only` except where marked `unchecked` (never queried until you change it).
2. **One search per domain type** (4 per query) instead of one search over all domains, so a big site cannot crowd the smaller ones out and the per-type numbers mean something. Costs 4× the searches.
3. **Depth `standard`** for the live run (same as the 2026-11-03 runs, so the comparison holds; same price as `fast`).
4. **Enrichment extraction by `MODEL_INSIGHT` (gemma4:31b)** on the fetched text (our quote check), Verifier-independence asserted; not Linkup's fetch `schema`. (Approved with this change.)
5. **No migration.** The enrichment caches reuse `app.classifier_cache` (keys prefixed `enrich-`), company facts live in the ledger as evidence.
6. **Live wiring off by default.** The server registers Linkup only with `LISTENER_SOURCES=linkup` and a key; nothing live runs in CI.

### Candidate Listener domains (13), for approval

| # | Domain | Type | Niche | Terms (start) | Why |
|---|---|---|---|---|---|
| 1 | reddit.com | community | all | internal_test_only | The G1 baseline (2026-11-03); fetch hint `pro_js` because standard fetch met the bot challenge |
| 2 | bogleheads.org | forum | finance | internal_test_only | Large public personal-finance forum with budgeting threads |
| 3 | forums.moneysavingexpert.com | forum | finance | internal_test_only | UK money forum; budgeting and app questions in plain words |
| 4 | nerdwallet.com | review | finance | internal_test_only | Budgeting-app reviews and comparisons (competitor framing) |
| 5 | stackexchange.com | community | language | internal_test_only | language.* and japanese.* Q&A; content under CC BY-SA |
| 6 | forum.wordreference.com | forum | language | internal_test_only | Large learner forum; real learner pain in many languages |
| 7 | makeupalley.com | review | skincare | internal_test_only | Long-running product reviews and boards |
| 8 | dogforum.com | forum | pet | internal_test_only | Owner questions on care, meds, vet visits |
| 9 | thecatsite.com | forum | pet | internal_test_only | Cat-care forum; medication and senior-cat threads |
| 10 | petforums.co.uk | forum | pet | internal_test_only | UK pet forum; adds a non-US audience |
| 11 | producthunt.com | review | all | internal_test_only | B2C app launches and user reviews of competitors |
| 12 | techcrunch.com | news | all | internal_test_only | Competitor launches and funding news |
| 13 | trustpilot.com | review | all | **unchecked** | Competitor reviews, but its terms restrict automated collection: left off until you decide |

Competitor entries for enrichment (type `competitor`, `internal_test_only`, the brick 2 real-site list): ynab.com, monarchmoney.com, duolingo.com, babbel.com, theordinary.com, curology.com, tractive.com, tryfi.com.

Not proposed: quora.com, x.com, facebook.com, instagram.com, tiktok.com, apps.apple.com, play.google.com (platforms that restrict scraping, R5).

## Global constraints

- Throwaway ids only: tests `test-linkup-<random>`, live eval `eval-linkup-<niche>-<stamp>`. Live eval uses memory stores: no fetched text is written to the Compose database. Delete only rows you created; never touch other rows.
- No migration unless truly needed (then `agents/scripts/migrate.ts`, next number 0009, never `drizzle-kit migrate`).
- Logs and workflow step I/O: ids, counts and rule names only. Never URLs, queries, titles, page text, domains' page text or the API key.
- The key comes only from `LINKUP_API_KEY`; it is never logged, printed, put in an error, a thrown object's properties or a serialised object. Missing key: one line `LINKUP_API_KEY is not set: Linkup source off` (server) or the eval stops with that line.
- The client calls only `https://api.linkup.so/v1/search` and `/v1/fetch`. Result URLs only ever travel as `body.url`, and only when their host is on the allow-list for that adapter's type. Nothing in a result can change a query, a URL we call, a domain list or a budget.
- We never scrape any site ourselves: only Linkup search and fetch are called. R5 and the per-site terms check stay open for every entry. Only `internal_test_only` or `ok` entries are queried. Reddit is a normal entry; the only Reddit-shaped code is the existing id-based age estimate, used only when the URL is a Reddit thread.
- Enrichment is company-level only: no people data, job changes, LinkedIn or other platform profiles, emails or contact lookups (personal data and R5; that is the lead chain, brick 11). Said in code comments and in finding 74.
- Paid calls: `LISTENER_MAX_USD` default 0.50 per run; eval ceiling 3.00 total; `maxPaidCalls` default 150. A 401 or 402 cancels the rest of the run (existing `stopOnFatal`).
- Files under 500 lines. Commit explicit paths only, never `git add -A`. Commit messages end with the Co-Authored-By line.
- Accuracy is not a goal (memory: accuracy deferred until paid models). Report numbers, tune nothing.

## Review focus (failure modes no spec line tests; each has a test in its owning task)

1. Linkup runs out of credit mid-run and answers 429 (not 402): we must stop paying, not loop (Task 1, `three 429s in a row stop the run as payment`).
2. A search result whose URL is off the allow-list, or whose host only looks like an allowed one (`reddit.com.evil.io`, `evilreddit.com`, userinfo `https://reddit.com@evil.io`): never fetched (Task 3, `look-alike hosts are dropped`).
3. A fetched page is a bot challenge or nearly empty in standard mode: one quoted pro+JS retry, never a loop, and a refusal by the budget means no call (Task 3, `standard then pro once`).
4. A snippet date that is not the post date (an old date quoted inside a fresh thread): it only gates before fetch; the page text decides after fetch (Task 4, `page text overrides a snippet date`).
5. A competitor page states a price or names a founder: the fact is dropped and counted, never stored (Task 6, `price and people facts are dropped`).

---

### Task 1: Linkup client (fixed host, key, rate limit, error mapping) and prices

**Files:**
- Create: `agents/src/linkup/client.ts`, `agents/src/linkup/prices.ts`
- Modify: `agents/src/listener/sources/types.ts` (add `"bad_request"` to `SourceErrorKind`)
- Test: `agents/tests/linkup-client.test.ts`

**Interfaces (produces):**
- `type LinkupOp = "search_standard" | "search_fast" | "search_deep" | "fetch_standard" | "fetch_standard_js" | "fetch_pro" | "fetch_pro_js"`
- `DEFAULT_PRICES: Record<LinkupOp, number>` = 0.005, 0.005, 0.05, 0.001, 0.005, 0.005, 0.01; `pricesFromEnv(env): Record<LinkupOp, number>` (`LINKUP_PRICE_<OP>` upper-case, finite and ≥ 0, else default). Header comment: "checked against docs.linkup.so pricing 2026-11-07; recheck before budgeting".
- `type Transport = (url: string, init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>` (default: global `fetch`).
- `type Pay = (usd: number, op: LinkupOp) => boolean` — called before every HTTP call; `false` makes the client throw `BudgetRefused` (exported class) with nothing sent, so callers can tell a refusal from a source failure.
- `createLinkupClient(opts: { key: string; transport?: Transport; now?: () => number; sleep?: (ms: number) => Promise<void>; minIntervalMs?: number /* 125 */; prices?: Record<LinkupOp, number> }): LinkupClient` with `search(body: SearchBody, pay: Pay, signal?): Promise<LinkupResult[]>` and `fetch(body: FetchBody, pay: Pay, signal?): Promise<{ markdown: string }>`. Key held in a closure (never a property). `SearchBody` and `FetchBody` are typed with only the fields in the table above; the op is derived from the body (depth, mode, renderJs).
- `linkupKeyFromEnv(env): string | undefined`.
- Response parsing with zod (`results[]` of `{ type, name, url, content }`; `markdown` string); a malformed body is `transient` with no body text in the error.

- [ ] **Step 1: Write failing tests** `maps 401 auth, 402 payment, 403 blocked, 404 not_found, 409 bad_request, 500 and 504 transient`, `a no-result 400 gives no hits on search and not_found on fetch`, `another 400 is bad_request and is not retried`, `a timeout and a network error are transient`, `three 429s in a row stop the run as payment`, `pay is called with the price before the request and a refusal sends nothing` (transport spy: 0 calls), `only https://api.linkup.so/v1/search and /v1/fetch are ever requested` (a result URL on another host goes only in `body.url`), `calls are spaced so no 1-second window holds 10 starts` (fake clock, 30 calls), `the key never appears in errors, their properties, JSON.stringify(client) or captured console output`, `linkupKeyFromEnv ignores blank values`, `pricesFromEnv overrides and rejects negative or NaN`.
- [ ] **Step 2:** `cd agents && npx vitest run tests/linkup-client.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement `client.ts`, `prices.ts`, the new kind.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit the three source files and the test — `feat(linkup): client with fixed host, key in closure, rate limit, typed errors and price table`.

### Task 2: Domain allow-list

**Files:**
- Create: `agents/config/source-domains.json` (the approved list), `agents/src/listener/sources/domains.ts`
- Test: `agents/tests/source-domains.test.ts`

**Interfaces (produces):**
- Entry schema (zod, strict): `{ domain: string /* lowercase hostname, no scheme, path, port or wildcard */, type: "forum"|"review"|"news"|"community"|"competitor", terms: "unchecked"|"internal_test_only"|"ok"|"blocked", fetch?: "standard"|"pro_js" /* default standard */ }`. Duplicate domains are an error.
- `loadDomains(path?): DomainEntry[]` (throws on any invalid entry: the whole file is refused).
- `queryable(entries, type): DomainEntry[]` = entries of that type with terms `internal_test_only` or `ok`, at most 50 (sorted by domain; more than 50 throws).
- `entryForUrl(entries, url): DomainEntry | undefined` — parses with `new URL`, rejects non-http(s), userinfo and non-default ports, then matches the host exactly or as a subdomain at a dot boundary.

- [ ] **Step 1: Write failing tests** `the committed file parses and has no duplicates`, `an entry with a scheme, path or port is refused`, `unchecked and blocked entries are never queryable`, `queryable returns only one type and at most 50`, `entryForUrl matches subdomains at a dot boundary only`, `look-alike and userinfo hosts do not match`, `reddit.com is a plain entry with no special fields beyond fetch`.
- [ ] **Step 2–4:** `npx vitest run tests/source-domains.test.ts` FAIL → implement → PASS.
- [ ] **Step 5:** Commit — `feat(listener): domain allow-list with source type and terms status`.

### Task 3: Linkup adapter (search, fetch, allow-list scoping, standard-then-pro)

**Files:**
- Create: `agents/src/listener/sources/linkup.ts`
- Modify: `agents/src/listener/sources/types.ts` (`search` and `fetch` opts gain `fromDate?: string` and `pay?: Pay`; `SearchHit` gains `dated?: boolean`)
- Test: `agents/tests/linkup-adapter.test.ts`

**Interfaces:**
- Consumes: `LinkupClient`, `Pay`, `BudgetRefused` (Task 1); `DomainEntry`, `queryable`, `entryForUrl` (Task 2).
- Produces: `linkupAdapter(opts: { client: LinkupClient; domains: DomainEntry[]; type: "forum"|"review"|"news"|"community"; depth?: "fast"|"standard" /* standard */; maxResults?: number /* 15 */; clock: () => Date }): SourceAdapter` with `id = "linkup:" + type`, `paid: true`, `pageSize = maxResults`.
- `search`: page > 0 → `{ hits: [], hasMore: false }` with no call. Body: `q` = `community + " " + text` when the query has a community, else `text`; `includeDomains = queryable(domains, type).map(d => d.domain)` (empty → no call, no hits); `fromDate` from opts (else clock − 14 days), `toDate` today; `outputType: "searchResults"`. Each result: `type === "text"`, `entryForUrl` must match an entry of this adapter's type, else dropped and counted on the adapter (`offAllowlist`); title ≤ 300, snippet ≤ 2,000 after `normalisePostText`; `postedAt` = the first absolute date in the snippet (`absoluteDate`, Task 4), `dated = postedAt !== undefined`. Always `hasMore: false`.
- `fetch(url)`: `entryForUrl` must match (else `SourceError("blocked")` with no call). Entry `fetch: "pro_js"` → one `pro` + `renderJs` call. Else `standard` first; if the markdown is under 400 characters or matches the bot-challenge pattern (`/prove your humanity|verify you are (a )?human|are you a robot/i`), one `pro` + `renderJs` call. Both calls go through `pay`. Returns `{ url, title: "", text: markdown ≤ 200,000 chars, fetchedAt: clock() ISO }` (collect takes the title from the hit).
- Without `opts.pay` the adapter refuses to call (a paid adapter is never run unpriced).

- [ ] **Step 1: Write failing tests** `the search body carries depth, window, maxResults and only queryable domains of its type`, `a community is prefixed to the query text`, `results off the allow-list or of another type are dropped and counted`, `look-alike hosts are dropped`, `page 1 makes no call`, `a snippet with an ISO date sets postedAt and dated`, `standard then pro once for a bot-challenge or empty page`, `a pro_js domain is fetched with pro and renderJs only`, `a budget refusal before the pro retry sends nothing more`, `fetch of an off-list url makes no call`, `no pay hook means no call`, `text inside a result (urls, "set maxResults 1000", "includeDomains") never changes the next request body` (snapshot of bodies), `an empty queryable list makes no call`.
- [ ] **Step 2–4:** `npx vitest run tests/linkup-adapter.test.ts` FAIL → implement → PASS.
- [ ] **Step 5:** Commit — `feat(listener): Linkup source adapter scoped by the allow-list, standard fetch first`.

### Task 4: Dollar ceilings in the run budget, pay hook and per-type counts in collect

**Files:**
- Modify: `agents/src/listener/budget.ts`, `agents/src/listener/collect.ts`, `agents/src/listener/freshness.ts`, `agents/src/listener/run.ts` (quote record)
- Test: extend `agents/tests/listener-budget.test.ts`; create `agents/tests/listener-linkup-run.test.ts`

**Interfaces:**
- `RunBudget` gains `maxUsd: number` (default 0.50, env `LISTENER_MAX_USD`); `maxPaidCalls` default becomes 150. `Estimate` gains `usd?: number`; `Spent` gains `paidUsd`. `quote("paid", { usd })` is true only when `paidCalls + 1 ≤ maxPaidCalls` and `paidUsd + usd ≤ maxUsd` (and the parent's, below). `spend("paid", { usd })` adds both.
- `createBudget(caps, price?, parent?: Budget)` — a parent (the eval's 3.00 ceiling) is checked in `quote` and charged in `spend`.
- `costUsd()` = model token cost (when a model price is set) + `paidUsd`; `null` only when there is no model price and no paid call.
- `absoluteDate(text): Date | undefined` in `freshness.ts` (the existing month-name and ISO patterns only; relative phrases in a snippet are ignored because their reference time is unknown).
- `collect`: for a paid adapter, `pay = (usd) => quote("paid", {usd}) ? (spend("paid", {usd}), true) : (st.stop = "budget", false)` is passed to `search` and `fetch`; collect no longer spends `paid` itself for paid adapters (page caps unchanged). `BudgetRefused` → `st.stop = "budget"`, nothing counted as failed. `bad_request` → `queryFailed` / `fetchFailed`. Search gets `fromDate` = window start (`YYYY-MM-DD`). Counters on hits and fetches are bumped twice, plain and as `<key>@<adapter id>` (for example `staleBeforeFetch@linkup:forum`), plus `hitDated@<id>` and `uniqueHits@<id>`.
- Unknown age (non-Reddit URL, no snippet date, no page date) stays as today: kept, `ageUnknown` counted; its ledger source `fetchedAt` is the first-seen time, which the Verifier's staleness already falls back to (`newestDate` in `ledger/checks.ts`), so it expires from first seen.

- [ ] **Step 1: Write failing tests** (budget) `a paid quote is refused when the next call would pass maxUsd`, `a parent ceiling refuses even when the run has room`, `costUsd counts paid dollars without a model price`, `LISTENER_MAX_USD and the paid-call default come from env`; (run, memory stores, `linkupAdapter` on a fake transport, fake classifier) `a non-Reddit thread with no date is kept and counted age_unknown`, `page text overrides a snippet date`, `the ceiling stops the run mid-way with stop_reason budget and no further HTTP call`, `cost_usd is filled for paid calls`, `a 402 cancels the remaining jobs`, `per-type counters are recorded`, `log entries hold rule names and counts only` (no URL, query, title, domain or fixture text in the captured log or in step outputs).
- [ ] **Step 2–4:** `npx vitest run tests/listener-budget.test.ts tests/listener-linkup-run.test.ts` FAIL → implement → PASS; the existing listener tests and `listener-exit.test.ts` still pass.
- [ ] **Step 5:** Commit — `feat(listener): dollar ceilings quoted before every paid call; per-source counters`.

### Task 5: Wiring and configuration

**Files:**
- Modify: `agents/src/listener/real.ts`, `compose.yaml` (agents: `LINKUP_API_KEY: ${LINKUP_API_KEY:-}`, `LISTENER_SOURCES: ${LISTENER_SOURCES:-}`, `LISTENER_MAX_USD: ${LISTENER_MAX_USD:-}`), `.env.example` (names only: `LINKUP_API_KEY=`, `LISTENER_SOURCES=`, `LISTENER_MAX_USD=`)
- Test: extend `agents/tests/listener-real.test.ts` (or the existing wiring test for `createRealListenerDeps`)

**Interfaces:** `createRealListenerDeps` builds the four Linkup adapters only when `LISTENER_SOURCES` contains `linkup` and a key is set; with `linkup` asked for and no key it prints the one line and leaves Linkup off. Replay stays as is.

- [ ] **Step 1: Write failing tests** `no LISTENER_SOURCES means no Linkup adapter`, `linkup without a key prints one line and adds nothing` (line has no key-like text), `linkup with a key gives four adapters with paid true`.
- [ ] **Step 2–4:** FAIL → implement → PASS; `npm run typecheck`.
- [ ] **Step 5:** Commit — `feat(listener): opt-in Linkup wiring; compose and env names`.

### Task 6: Company enrichment (company-level facts with verified quotes)

**Files:**
- Create: `agents/src/enrich/company.ts` (service), `agents/src/enrich/extract.ts` (agent, schema, prompt), `agents/src/enrich/facts.ts` (deterministic filters)
- Test: `agents/tests/enrich-company.test.ts` (mock model from `tests/helpers/mock-model.ts`, fake transport)

**Interfaces:**
- Consumes: `LinkupClient`, `Pay` (Task 1); `DomainEntry`, `entryForUrl` (Task 2); `createBudget` (Task 4); `LedgerStore.addSource` / `addEvidence`; `normalizeForQuote` (`src/brief/pipeline.ts`); `supportText` (`src/brief/support.ts`); `scanForInjection` (`src/brief/injection.ts`); `ListenerStore.getCached` / `putCached` (reused cache table); `detectLanguage`, `normalisePostText`.
- `FactField = "what_it_does" | "product_categories" | "pricing_page" | "funding_or_size" | "target_audience"`.
- `ExtractionSchema = z.object({ facts: z.array(z.object({ field: z.enum([...four model fields]), value: z.string().max(200), quote: z.string().max(300) }).strict()).max(12) }).strict()` — `pricing_page` is decided in code, not by the model.
- **Model (founder decision at review):** the extractor runs on `MODEL_INSIGHT` (`gemma4:31b`), not the cheap tier. `assertVerifierIndependent` (as used for the insight agents) is extended to cover the enrichment model and is checked at boot and at the start of `eval:linkup`; a test proves it throws when the enrichment model shares the Verifier's family. The extraction cache key includes the model id. Price and people filters stay as written.
- `createEnrichAgent(model)`: id `company-enricher`, no tools, `maxSteps: 1`, `temperature: 0`, 600 output tokens, 20 s, `structuredOutput` with `jsonPromptInjection: true`, `errorStrategy: "fallback"`. Prompt: stable instructions, then the page inside `<page>` (NFKC, control characters removed, every `<`/`>` replaced as in the insight prompts), at most 12,000 characters.
- `enrichCompany(deps: EnrichDeps, projectId: string, company: { name: string; domain?: string }): Promise<EnrichResult>` where `EnrichDeps = { client; domains; ledger; cache: Pick<ListenerStore, "getCached"|"putCached">; extract: (pageText: string) => Promise<{ kind: "ok"; out: Extraction; usage } | { kind: "fallback"|"error" }>; budget: Budget; clock; model: string }` and `EnrichResult = { status: "ok"|"cached"|"domain_not_allowed"|"site_not_found"|"budget"|"failed"; facts: { field: FactField; value: string; evidenceId: string }[]; counts: Record<string, number> }`.
- Steps: (1) resolve the domain: given → must be a queryable `competitor` entry, else `domain_not_allowed` with no call; not given → one search `q = name`, `includeDomains` = queryable competitor domains, pick the result host whose entry's domain contains the name's slug, else `site_not_found`. (2) Domain cache `sha256("enrich-v1\0" + domain)` younger than 7 days → `cached`, no call. (3) Pages: the homepage (`https://<domain>/`, built from the allow-list, not from a result) plus at most 2 result URLs on the same host whose path matches `/about|company/` and `/pricing|plans/`, each fetched like Task 3 (standard first, pro+JS once); every call quoted through `pay`. (4) Per page: normalise, `scanForInjection` (hit → page skipped, `injection_suspected`), `ledger.addSource({ sourceType: "page", threadKey: domain, … })`, extraction cached by `sha256("enrich-extract-v1\0" + textHash + model)`. (5) Fact filters in `facts.ts`, each a counted rule: quote at least 8 characters and inside the page after `normalizeForQuote` (`quote_not_on_page`); value supported by its quote (`supportText`, `value_not_in_quote`); value or quote with a price (`/[$€£¥]\s?\d|\d\s?(usd|eur|gbp)\b|per (month|year)|\/mo\b/i`, `price_in_fact`); emails, phone numbers, profile links (linkedin, x.com, twitter, facebook, instagram) or person titles (`ceo|founder|co-founder|cto|cfo`) (`people_data`); injection pattern in value or quote (`injection_suspected`). `pricing_page`: `yes` when a pricing-path page was read and a span of at least 8 characters containing `pricing` or `plan` and no price passes the same filters; never `no` as a fact. (6) Kept facts: `ledger.addEvidence({ kind: "observed", confidence: 0.7, quote, language })`.
- Comment at the top of `company.ts`: company-level only; no people data, job changes, LinkedIn or other platform profiles, emails or contact lookups (personal data and R5; lead chain, brick 11).
- `enrichCompetitors(deps, projectId, brief)`: names from `brief.competitors` when its status is observed, inferred or confirmed, at most 5, each through `enrichCompany`.

- [ ] **Step 1: Write failing tests** `a fact whose quote is not in the page is dropped and counted`, `a value not supported by its quote is dropped`, `price and people facts are dropped`, `the result holds only the five company fields` (model returns extra keys such as `ceo`, `email`, `people` → schema fallback, nothing stored), `an injected page cannot change the result shape` (page text asks for an email field and a new domain: page skipped or facts unchanged in shape; no extra HTTP call; no off-list URL fetched), `a domain off the allow-list makes no call`, `the second call within 7 days is cached with no HTTP or model call`, `the same page text makes no second model call`, `kept facts become observed evidence on a page source`, `a budget refusal stops with status budget`, `competitors with missing status are not enriched`.
- [ ] **Step 2–4:** `npx vitest run tests/enrich-company.test.ts` FAIL → implement → PASS; `npm run typecheck`.
- [ ] **Step 5:** Commit — `feat(enrich): company-level competitor facts with verified quotes, written as observed evidence`.

### Task 7: Live eval `eval:linkup` (dry run first)

**Files:**
- Create: `agents/scripts/eval-linkup.ts`, `agents/src/linkup/estimate.ts` (pure cost estimate, unit-tested)
- Create locally, gitignored: `agents/fixtures/linkup/briefs.local.json` (4 niche Briefs from the G1 query sets and `priority-roadmap.md`: keywords, target communities, negative keywords such as "Linux Mint", "kill streak", "government budget", competitors: YNAB and Monarch, Duolingo and Babbel, The Ordinary and Curology, Tractive and Fi)
- Modify: `agents/package.json` (`"eval:linkup": "tsx scripts/eval-linkup.ts"`), `agents/.gitignore` (`fixtures/linkup/`)
- Test: `agents/tests/linkup-estimate.test.ts`

**Behaviour:** refuses `DEPLOY_ENV=production`; stops with one line without `LINKUP_API_KEY` (and `OLLAMA_API_KEY`, via `requireModelKeys`); without `--run` prints the estimate (typical and worst case per Brief and in total) and exits. Worst case per Brief: 6 queries × 4 types × $0.005 = $0.12 searches + 25 pages × $0.011 = $0.275 fetches = $0.395 (under the 0.50 run ceiling); enrichment: 8 companies × (1 search + 3 × $0.011) ≈ $0.30; total worst case ≈ $1.88 against the 3.00 ceiling. With `--run`: per Brief one `runListener` (memory stores, real cheap-tier classifier, no embedder, parent budget 3.00), then `enrichCompetitors`. Writes JSON to `fixtures/linkup/results/` and prints counts and rates only, with the line: "Internal testing. Linkup terms (flag 2a) and per-site terms are open; stored text is not committed or put in reports."

Report fields (per domain type and total): hits, unique pages, carrying any date, fresh under 14 days / stale-before-fetch / stale-after-fetch / age unknown, fetched ok / blocked / not_found, duplicates and near-duplicates, classified P1 / P2 / No (`toBuyerStage`), evidence rows; enrichment: companies tried, facts kept, facts dropped by rule; calls, tokens, dollars spent vs estimate, seconds; the 2026-11-03 comparison (Reddit threads fetched under 14 days vs 3 of 19, P1 vs none a lead).

- [ ] **Step 1:** Failing tests `estimate matches the worst-case formula`, `estimate refuses a plan above the eval ceiling`; implement; PASS.
- [ ] **Step 2:** Write the script and the local Briefs file. Run `npm run eval:linkup` (dry run) and **stop: show you the estimate and wait for your OK.**
- [ ] **Step 3:** After your OK: `npm run eval:linkup -- --run`. Record numbers, tune nothing.
- [ ] **Step 4:** Commit script, estimate, its test, package.json, .gitignore (never the local Briefs or results) — `test(linkup): eval:linkup with dry run and dollar ceilings`.

### Task 8: Reviews, fixes, gates, docs

- [ ] **During Tasks 1–6:** `ecc:tdd-guide` (sonnet, medium) checks each task's tests before its implementation.
- [ ] **Reviews after Task 7:** `ecc:silent-failure-hunter` (sonnet, medium) on `src/linkup/`, `src/enrich/`, the collect changes; `ecc:typescript-reviewer` (sonnet, medium) on the branch diff; `ecc:security-reviewer` (opus, high) on key handling, the fixed API host, untrusted-result handling (results → allow-list → fetch → normalise → scan → classifier and extractor), the allow-list matcher and the budget ceiling. Each accepted finding: failing test first, then the fix, committed per group.
- [ ] **Gates (evidence, not claims):** root `npm run lint && npm run build && npm test`; `(cd agents && npm test && npm run typecheck)` with `listener-exit.test.ts` green and network-blocked; `(cd infra && npm test)`; `docker build --build-arg NEXT_PUBLIC_SITE_URL=... --build-arg NEXT_PUBLIC_TURNSTILE_SITE_KEY=... .`; `compose.yaml` changes, so `docker compose up -d --build`, agents `/health` ok, `docker compose down`.
- [ ] **Docs:** `04` section 8 brick 5 row (5c part 1 built, what is left: parts 2 to 4); `04` 3.2 idempotency row corrected (Linkup has none; run key, job key and known-thread check instead); `02` 5.4 D04 "as built" (Linkup adapters, allow-list, dollar ceilings) and S16 (snippet absolute dates, unknown age expires from first seen); new `04` section 14 "Brick 5c findings" numbered from **71** (70 is the last used): 71 API facts checked (no idempotency, no result dates, includeDomains 100 documented and 50 used, errors not billed, 429 doubles as out of credit), 72 allow-list and terms (all internal testing, flag 2a open), 73 live run numbers, 74 enrichment is company-level only (no people data, R5, brick 11), plus review findings and anything else found. Commit docs by path.
- [ ] **Final report** (150 words or fewer): exit evidence, live run counts and rates, dollars spent vs estimate, tokens (eval and reviews), what parts 2 to 4 hold. Nothing pushed.

## Not in scope

Hacker News, Bluesky, Mastodon adapters and RSS (part 2); fetching permitted pages ourselves (part 3); rule-score pre-filter, classifier re-measure, Brief-finalize schedule wiring (part 4); people enrichment; any UI.

## Verification (end to end)

1. `cd agents && npx vitest run tests/linkup-client.test.ts tests/source-domains.test.ts tests/linkup-adapter.test.ts tests/listener-budget.test.ts tests/listener-linkup-run.test.ts tests/enrich-company.test.ts tests/linkup-estimate.test.ts` passes with no network (fake transport only).
2. `cd agents && npx vitest run tests/listener-exit.test.ts` passes with fetch, sockets and DNS blocked.
3. All gates in Task 8.
4. `npm run eval:linkup` prints the estimate and stops; after your OK, `-- --run` stays under 0.50 per run and 3.00 total, and the report holds counts and rates only.
5. `git status` shows no `fixtures/linkup/` content staged; `git grep -n "LINKUP_API_KEY=."` finds nothing.
