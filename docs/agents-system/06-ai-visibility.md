# AI visibility: metrics and the mention judge

Written 2026-11-11 (batch V2-d). Idea source: Elmo (MIT, github.com/elmohq/elmo): its definitions are a reference, not the spec. No code is copied.
Plan: `docs/superpowers/plans/2026-11-11-v1-v2-dashboard-visibility.md`.

## 1. What is stored

- **Answer** (`vis_answers`): what one engine said to one prompt on one day. Append-only.
- **Mention row** (`vis_mentions`): for one judged answer and one tracked entity (the brand or a competitor): a verdict, whether it is a mention, its position and a quote. One row per tracked entity per judged answer, so every entity shares the same denominator.
- **Daily cell** (`vis_daily`): counts per day, engine, prompt and entity, rebuilt from judged answers.

## 2. The judge

1. **Clean** the answer (markdown links, `[1]` citation markers, HTML tags and emphasis marks removed; capped at 20,000 characters). Offsets map back to the original text.
2. **Pre-pass in code:** a whole-word, case-insensitive match of each entity's name, aliases and domains. An entity with no hit gets `no_info` without a model call. An answer that names nobody is judged `no_info` for everyone with no model call.
3. **One model call per answer** for the named entities. The model sees the cleaned answer and, per entity, the candidate passages (the sentence with the hit plus up to two following sentences, at most 12). It returns, per entity, a verdict and the id of the passage that best shows it.
4. **Verdicts:** `positive`, `neutral`, `negative`, `mixed` (these four are mentions), and `other_meaning` (the name is an everyday word or means something else), `other_company` (a different company with a similar name), `no_info` (not actually discussed). The brand-name-as-everyday-word case is the main reason the judge exists.
5. **Quote** = the original answer text of the chosen passage (`answer.slice(start, end)`, at most 2,000 characters). It is made by code, never written by the model. A passage id we did not send makes the whole answer `unjudged` (`judge_foreign_passage`).
6. **Position** is computed in code: the rank, by first-mention offset, among the tracked entities the judge marked as mentioned (1 = named first).
7. **No substitute verdict.** If the judge fails or answers unusably, the answer stays `unjudged` (`judge_unavailable`) and counts in no metric.
8. The judge is replaceable: `MentionJudge` has the same input and output for our LLM judge and for a candidate classifier (Laya, section 5). Rows carry `judge_version`, so history can be re-judged and two judges compared.
9. The judge model must not come from an answer engine's vendor (OpenAI, Anthropic, Google, Perplexity). `MODEL_VIS_JUDGE` defaults to `bedrock/mistral.mistral-large-3-675b-instruct` (chosen in `04` item 86: verdict accuracy 0.910, full coverage, about three cents for the 76-call evaluation); it needs AWS credentials (your CLI session and `AWS_REGION`).

## 3. Definitions

**Scope.** Answers with `status = ok` and `judge_status = judged`, inside the range, filtered by engine when a model filter is set. "All models" pools answers; it does not average engines.
**Mention.** An answer mentions entity *e* when *e*'s verdict is positive, neutral, negative or mixed.

| Metric | Formula | When there is nothing |
|---|---|---|
| **Visibility(e)** | answers mentioning *e* ÷ answers in scope | null when no answers |
| **Share of voice(e)** | answers mentioning *e* ÷ the sum, over all tracked entities, of answers mentioning them | null when the sum is 0 |
| **Sentiment(e)** | (positive + 0.5 × (neutral + mixed)) ÷ (positive + neutral + mixed + negative), over *e*'s mentions; 0 to 1 | null when *e* has no mentions; "small sample" under 5 mentions |
| **Position(e)** | mean of *e*'s position over answers mentioning *e*; lower is better | null when *e* has no positioned mention |

**Daily series.** The point for day *d* is the metric over the trailing 7 days ending on *d*. A window with no answers is null, never 0.
**Charts.** The dashboard types hold numbers, so the live views start the series on the first day that has data and carry the last known value across later gaps (a missed weekly run). They never invent days before the first data. Totals for an entity with no data show 0 for sentiment and position (the types have no empty value); the empty state is the UI owner's to design.
**Change** = last point minus first point of the range.
**Prompt visibility** = the same formula restricted to one prompt. **Branded and non-branded** prompts are tagged by `system_tags` and can be split.
**Runs** (the dashboard's "total runs") = judged answers in scope.

## 4. Not in V2

Opportunities (V3-d: core built, section 9). Citations, fan-out, gaps and changes are counted since V3-a to V3-c (sections 6 to 8); the dashboard's citation count stays 0 until V3-e connects them.

## 5. Candidate judge: Laya (batch V2-e, not built yet)

Idea: score an open, local classifier against our LLM judge on the same labelled set. Source: the Laya README (read 2026-11-11; Apache-2.0, github.com/NandhaKishorM/laya). **Every number below is Laya's own claim until we score it.** Jev (TypeSafe) was the first candidate; there are no credits for it, so it is not scored.

- **What it is:** a classifier that writes no text. `laya-serve` answers `POST /v1/systemone` on Jev's wire protocol. Our code still builds the candidate passages and the quote.
- **Checkpoints:** `laya-typed-decisions` (fine-tuned; the main candidate), `laya-multilingual` (for non-English answers), base `laya` (near chance zero-shot, not scored). Optional later: the vega reader.
- **How we ask:** per named entity, a Choice over the 7 verdicts (semantic labels) and a Choice over passage ids. A mention is the summed probability of the four sentiment verdicts, reported at 0.5 and at 0.3. Gating uses `answer_confidence` (or `route` for vega), never `confidence`, which is computed differently from Jev's.
- **Known limits:** weak sentiment (DAIR Emotion 0.595, SST-5 0.372), negation failures (issue 377), `noul` can follow its labels (we do not use it), English checkpoint collapses outside English, about 20 options per question, small state room (about 978 tokens on the fine-tuned and multilingual checkpoints).
- **Decision rule:** our LLM judge stays the default unless Laya beats it on mention F1 and verdict accuracy with non-overlapping Wilson 95% intervals. The hard-negation block (unlike X, instead of X, not recommended, sarcasm) is reported separately.
- **Results (2026-11-11):** `04-build-order.md` section 16. The LLM judge stays the default: Laya's verdict accuracy was 0.54 against 0.92 for the LLM judge (scored with Gemini, vendor check skipped for the evaluation), and Laya was weak on "unlike X". Jev was not scored (no credits). The production judge model is chosen in step Q.

## 6. Citations (V3-a)

`src/visibility/citations.ts`, route `GET /visibility/citations?range=7|30|90` (default 30). Pure counting over stored answers: no model, no network, no new table. Scope: answers with `status = ok` inside the window (`range` days ending today, UTC); the previous window of the same length gives the change. A citation is one URL an engine attached to one answer.

| Field | Definition |
|---|---|
| `domains[]` | per domain: `count`, `share` (count ÷ all citations in the window), `category`, `changePercent` (against the previous window; **null** when the domain had no citations then), `exampleTitle` |
| `urls[]` | per URL: `count`, `promptCount` (distinct prompts), `avgPosition` (mean of the citation's place in its answer, 1 = first), `isNew` (absent from the previous window) |
| `categories[]` | count and share per category over **all** citations of the window (not only the rows kept in `domains`) |
| `byDay[]` | citations per day |

**Categories.** `brand` and `competitor` come from the project's tracked entities (a domain or any subdomain of one). `social`, `reviews` and `institutional` come from short fixed lists in the file (`.gov`, `.edu`, `.mil` and a few international bodies for institutional). Anything else is `other`. **Editorial** (news and review magazines, e.g. byrdie.com) is not assigned yet: we have no source list for it, so those domains show as `other` until one is added. The dashboard's page-type split (listicle, forum, ...) is not computed either; it would need the page, not just the URL.

The response carries titles, URLs and domains only, never answer text. Rows are capped (50 domains, 100 URLs); totals cover everything.

## 7. Fan-out (V3-b)

`src/visibility/fanout.ts`, route `GET /visibility/searches?range=7|30|90`. When an engine searches the web to answer a prompt, the queries it ran are stored per answer. Queries are lower-cased and de-spaced; a query repeated inside one answer counts once.

- **Fan-out run** = an ok answer with at least one stored query. **Unknown** = an ok answer of an engine with none: the engine did not tell us, which is not the same as "it did not search". Both are shown per engine.
- `prompts[]` (fan-out runs, distinct queries, mean queries per run, top variations), `topQueries[]` (runs, distinct prompts, which prompts), `terms[]` (words in the queries, English stop words removed).
- **Word changes** compare the words of the prompt with the words of the queries run for it, per fan-out run: *added* = in a query, not in the prompt; *preserved* = in both; *dropped* = in the prompt, in none of that answer's queries. `sharePct` = the share of fan-out runs where it happened. Stop words are flagged (`isStop`), English only; other languages are counted like any other word.

## 8. Gaps and what changed (V3-c)

`src/visibility/gaps.ts`, route `GET /visibility/gaps?range=7|30|90`. Counting only, no model. Same window rules as section 6.

- **`contentGaps[]` (per prompt):** `competitorCitationCount` = citations whose domain is a tracked competitor's own site (or a subdomain); `brandCitationCount` = the same for the brand's domains; `uniqueCompetitors`; `brandAbsent` = the brand's site was cited zero times for that prompt. Only prompts with at least one competitor citation are listed, most first. A competitor with no domain on file can never match, so add domains to the tracked entities for this to be complete.
- **`sourceGaps[]` (per third-party domain):** judged answers only. A *gap answer* names at least one tracked competitor and not the brand (from the judge's verdicts, using the judge version recorded on the answer). For each domain cited in gap answers: `gapAnswers`, `brandAnswers` (how often the same domain was cited in an answer that did name the brand), the prompts and competitors involved, and its top 3 URLs. The brand's and competitors' own domains are left out. This is the list opportunities (V3-d) will start from: a domain with many gap answers and no brand answers is the clearest place the brand is missing.
- **`whatsChanged`:** `newUrls`, `droppedUrls`, `newDomains`, `droppedDomains` against the previous window, most cited first, 10 each.

## 9. Opportunities (V3-d, core built; no route or storage yet)

`src/visibility/opportunities/`. For the top source gaps (section 8), a writer suggests where the brand should get cited, and the Verifier checks the fact behind each suggestion.

1. **Evidence pack (`pack.ts`).** For each of the top 5 gap domains, up to 3 gap answers become ledger sources of type `answer` (migration 0010). The source is a short excerpt: the engine, the day, the question, then the sentence where the judge saw a competitor named and the line saying which source the answer cited from the gap domain. The evidence is **one quote holding both**, because two separate quotes cannot show that the sentence and the citation belong to the same answer (the second eval showed the independent judge could not confirm a claim that joined them). The quote is a real substring of the stored excerpt, so the Verifier's span check applies. The source URL is a reserved `.invalid` address (it can never be fetched); each answer is its own thread.
2. **Writer (`agent.ts`).** The insight model (mid tier, Bedrock) sees only `<domain>` blocks with counts made by code and the quotes. It returns per domain a category (Creation, Existing content or Outreach), a one-line title, and a claim: the fact, citing evidence ids. Unknown extra keys in its answer are dropped, not fatal (a strict schema threw away two whole answers in the second eval). Run budget guard before every step; evidence-id guard on the answer (fail closed).
3. **Code checks before the Verifier (`run.ts`).** The domain must be one we gave the writer, once; every cited id must belong to that domain's own evidence; the claim must be a `competitor` claim; every number in the claim text must appear in the quotes it cites (counts come from code, never from the writer), and every number in the title must have been shown in the prompt (ledger ids are stripped first, so digits inside them do not count); the claim text may not use an absence or total word (never, only, always, every, none, ...), which a single answer's quote cannot show. A draft that fails is a gap with a reason and never reaches the Verifier. Numbers written in words are not caught.
4. **Verifier.** Deterministic checks, then the independent judge (another model family). **Only a `verified` claim ships.** A downgraded claim (the judge found it only partly supported) is a gap with reason `partially_supported`, and its claim stays in the ledger. Confidence follows the claim (verified and strong is high, verified and moderate is medium, anything else low).

The shipped record (`Opportunity`) carries the domain, its category, the writer's title and category, the claim id, and the counts and names from code (`gapAnswers`, `brandAnswers`, `competitors`, `prompts`). **The title and category are a recommendation, not a checked fact**; the claim is the checked part. Nothing is stored yet beyond the ledger rows (sources, evidence, claims). `npm run eval:opportunities` (AWS task `opportunities`) runs the real models on a synthetic world: shipped counts, an independent groundedness check, and two planted bad claims that must be stopped. Latest smoke result (`04` item 100): 9 shipped, all verified; independent judge 5 supported, 3 partial, 1 unsupported; both planted claims stopped. **Not yet fit to show users:** re-measure on a larger set with the paid models of step Q, with the bar set beforehand.

## 10. The live Sources and Searches views (V3-e)

`src/server/dashboard/live.ts` now fills the dashboard contract's `sources` and `searches` from the agents routes of sections 6 to 8, through the pure mappers `buildSources` and `buildSearches` in `src/lib/dashboard/source/compute.ts`. The three routes accept `engine=<engine id>` as well as `range`, so the dashboard's model filter works. The widgets still read the sample data directly until V1-c swaps their imports to the contract (it waits for "UI paused"); nothing here changes how they look.

- **Empty and error states.** No answers in the range: `empty` (`no_runs`), never sample numbers. Either call failing (Sources needs both citations and gaps) is an `error`, never a half-filled view.
- **Content gaps** in the view are the prompts where a competitor's own site is cited and the brand's never is.
- **Charts** (`trend`, `categoryTrend`) are shares of that day's citations, and have a point only on days with citations: a day with no run is not a zero share.
- **Left empty on purpose** (the server does not count them): page types and their trend, subreddits, Google Shopping, and the "editorial" category (those domains show as "other").
- **Opportunities are withheld**: `opportunities` is `{ citationTotal, summary: [], items: [] }` until their groundedness is re-measured (`04` item 100). Turning them on is a separate change with its own bar.

## 11. Not yet

Storing opportunities and a route that runs the writer under the project's monthly cap; the page-type, subreddit and editorial counts; and V1-c (the widgets reading the contract).
