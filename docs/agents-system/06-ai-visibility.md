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

Citations, content gaps, fan-out and opportunities (V3): the data is already stored per answer (`citations`, `sources`, `search_queries`). The dashboard's citation count is 0 until V3.

## 5. Candidate judge: Laya (batch V2-e, not built yet)

Idea: score an open, local classifier against our LLM judge on the same labelled set. Source: the Laya README (read 2026-11-11; Apache-2.0, github.com/NandhaKishorM/laya). **Every number below is Laya's own claim until we score it.** Jev (TypeSafe) was the first candidate; there are no credits for it, so it is not scored.

- **What it is:** a classifier that writes no text. `laya-serve` answers `POST /v1/systemone` on Jev's wire protocol. Our code still builds the candidate passages and the quote.
- **Checkpoints:** `laya-typed-decisions` (fine-tuned; the main candidate), `laya-multilingual` (for non-English answers), base `laya` (near chance zero-shot, not scored). Optional later: the vega reader.
- **How we ask:** per named entity, a Choice over the 7 verdicts (semantic labels) and a Choice over passage ids. A mention is the summed probability of the four sentiment verdicts, reported at 0.5 and at 0.3. Gating uses `answer_confidence` (or `route` for vega), never `confidence`, which is computed differently from Jev's.
- **Known limits:** weak sentiment (DAIR Emotion 0.595, SST-5 0.372), negation failures (issue 377), `noul` can follow its labels (we do not use it), English checkpoint collapses outside English, about 20 options per question, small state room (about 978 tokens on the fine-tuned and multilingual checkpoints).
- **Decision rule:** our LLM judge stays the default unless Laya beats it on mention F1 and verdict accuracy with non-overlapping Wilson 95% intervals. The hard-negation block (unlike X, instead of X, not recommended, sarcasm) is reported separately.
- **Results (2026-11-11):** `04-build-order.md` section 16. The LLM judge stays the default: Laya's verdict accuracy was 0.54 against 0.92 for the LLM judge (scored with Gemini, vendor check skipped for the evaluation), and Laya was weak on "unlike X". Jev was not scored (no credits). The production judge model is chosen in step Q.
