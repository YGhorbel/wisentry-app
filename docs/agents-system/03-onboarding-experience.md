# Onboarding experience: the Onboarding Guide (O01)

Status: design draft, no code. Written 2026-11-05. Decided with the founder in the brainstorm: onboarding is a **chat**, short by default, flexible, never a wall; the founder can answer as little or as much as they like; when they want to move on, the chat knows and lets them through; everything left blank is filled in; and it must be cheap to run. Items marked **(call)** are my choices, to be checked.

## 1. Goals and non-goals

| Goals | Non-goals |
|---|---|
| A founder reaches a useful workspace in about a minute with only a URL or a sentence | A long questionnaire or a fixed number of steps |
| Interactive: tap-to-answer chips, a live "Brief so far" panel, visible progress | Open-ended AI chat about anything |
| Never blocks: "Continue" works at any moment, including turn one | Collecting data we do not need (Brief fields only) |
| The Brief ends up complete, with honest labels for what was inferred | Pretending inferred facts are confirmed |
| Cheap: a few small-model calls per onboarding | A strong model in the loop |

Anti-goal: a chat that feels like a gate. If a founder says "just let me in", the product wins by getting out of the way.

## 2. The journey

```mermaid
flowchart TD
  A["Land on onboarding\n(warm the database)"] --> B["Guide: 'Drop your site link or describe what you are building'"]
  B --> C{"URL or text?"}
  C -- URL --> D["Read site (streamed progress)"]
  C -- text --> E["Extract Brief fields from text"]
  D --> F["Guide: 'Here is what I understood' + Brief panel fills in"]
  E --> F
  F --> G["Confirm / fix chips"]
  G --> H["Goal chips: audience, countries, demand, competitors"]
  H --> I{"Founder wants more?"}
  I -- yes --> J["Sharpen: audience, problem, competitors, communities, countries (optional, any order)"]
  J --> I
  I -- "no / continue / skip" --> K["Finalize: infer missing fields, label as inferred"]
  G -- "continue at any time" --> K
  K --> L["Brief v1 saved, first report starts (quote shown)"]
  L --> M["Workspace opens with the report filling in live"]
```

Two phases, but the founder never sees "phase":

| Phase | Fields | Behaviour |
|---|---|---|
| **Essentials** | Product (what it is), objective (what they want first) | The Guide asks for these first. When both exist, the "Save my Brief as it is" button becomes prominent. |
| **Sharpen** | Audience, problem, competitors, target communities, countries and languages, keywords | Optional. Asked one at a time, in the order that most improves the report, only while the founder keeps answering. |

## 3. What the founder sees

```
Desktop                                              Mobile (375px)
+------------------------------+-------------------+  +----------------------+
| Wisentry                     | Brief so far      |  | Wisentry   Brief [3] |
|                              | -----------------  |  |                      |
| Guide: What are you building?| Product    [ok]   |  | Guide: What are you  |
|                              | Audience   [~]    |  |  building?           |
| You:  habito.app             | Problem    [ ]    |  | You: habito.app      |
|                              | Goal       [ ]    |  | Guide: Reading...    |
| Guide: Reading habito.app... | Competitors[ ]    |  |                      |
|  [x] Homepage [x] Pricing    | Countries  [ ]    |  | [Yes] [Not quite]    |
|                              |                   |  |                      |
| Guide: A habit tracker for   | ----------------  |  | [ Type a message ]   |
|  busy parents. Right?        | 2 of 6 filled     |  | [Continue to space]  |
|  [Yes] [Not quite]           | [Continue ->]     |  +----------------------+
| [ Type a message          ]  |                   |   Brief opens as a bottom sheet
+------------------------------+-------------------+
```

Legend: `[ok]` confirmed, `[~]` inferred (editable, labelled), `[ ]` missing.

| Element | Behaviour |
|---|---|
| Chat | Streaming Guide text, user bubbles, quick-reply chips under the last Guide message, free typing always allowed |
| Site-reading progress | A short checklist streamed while the site is read ("Homepage", "Pricing", "About"), so the wait feels like work, not lag |
| Brief panel | Fields animate in as they are filled. A tap opens an inline edit. Status chip per field: confirmed, inferred, missing. A small progress line ("2 of 6") replaces any percentage |
| Continue button | Always visible. Label stays calm ("Save my Brief as it is"), never "Skip" |
| Edit by chat | "Change the audience to students" patches the Brief; the panel shows the change |
| Resume | Leaving and returning restores the thread and the panel |

Voice and look follow `docs/design-brief.md`: plain, specific, no hype, no prices, no invented stats. Signal Lime only on Night/Ink backgrounds; text on azure is white; respect `prefers-reduced-motion`; no horizontal scroll at 375px.

## 4. How the Guide decides what to say (the key cost and quality idea)

**Code runs the conversation; the model only understands and words.** The model never decides whether to continue, which field is next, or whether to read a site.

| Decision | Made by | Why |
|---|---|---|
| Is there a URL in the message? Read the site? | Code (URL detector) | Deterministic, free |
| Does the founder want to move on? | Code first (a short phrase list, plus the Continue button), model second (an `intent` field in the understand step) | The button is the guarantee; phrases and intent are the convenience |
| Which field to ask next | Planner function over `fieldStatus` and a priority list | Predictable, testable, no tokens |
| What to ask and how to word it | Model (cheap) | Natural phrasing in the founder's language |
| Quick-reply chips | Template per field + up to 3 values the model inferred from the site | Chips are cheap and keep answers structured |
| Applying a Brief change | Code, after zod validation | The model cannot write garbage into the Brief |

### 4.1 Per-turn flow (a small Mastra workflow, `onboardingTurn`) **(call)**

| # | Step | Kind | Notes |
|---|---|---|---|
| 1 | Guard the message | Processors | Normaliser, injection detector, PII detector, length cap |
| 2 | Detect URL and continue phrases | Code | Short-circuits step 3 when obvious |
| 3 | `understand` | Agent step, cheap tier, **no tools**, structured output | Input: the message and the Brief snapshot. Output: `intent` (answer, correction, question, continue, off-topic), `briefPatch`, optional `urlToRead` |
| 4 | Read site (if a URL) | Workflow `briefFromSite` (cached by URL hash for 24 hours) | Streams progress as `data-site-progress` parts |
| 5 | Apply patch | Code | Zod-validate, set `fieldStatus`, save a new Brief row |
| 6 | Plan | Code | Next field, or `finalize` if intent is continue or all essentials plus the founder's pace say so |
| 7 | `respond` | Agent step, cheap tier, streamed | Plain streamed text only. Chips come from code (templates per field, tapping one sends a structured turn that costs no model call). Gets the Brief snapshot and the single field to ask about, never the whole history |
| 8 | Persist | Code | Thread message saved with Mastra `Memory` (`lastMessages` about 6) |

**Decision (brick 3 spike, 2026-11-06).** Three wirings were run interleaved turn by turn on the cheap tier (`ollama-cloud/gpt-oss:20b`), 3 scripted conversations x 2 rounds x 5 turns, time to first reply text measured at the SSE body (30 turns each; site read stubbed; Mastra storage = local Postgres):

| Variant | Median time to first text | IQR | Model calls / turn | Tokens in / out per turn (est.) |
|---|---|---|---|---|
| A. Workflow (`prepare` then `complete`), reply piped into the step writer | 4.16 s | 3.18 to 5.62 s | 1.67 | 806 / 285 |
| B. Same two phases in plain code inside a route | 4.25 s | 3.31 to 5.21 s | 1.67 | 808 / 282 |
| C. One combined structured call, partial `reply` streamed | 2.32 s | 1.89 to 2.76 s | 1.00 | 737 / 46 |
| D. B with the model detectors on every message | 4.90 s | 4.26 to 5.75 s | 3.00 | 1346 / 284 |

A and B are within the noise, so **A is built** (per-step traces, nested `briefFromSite`, no custom plumbing). C is clearly faster, but it cannot be adopted as measured: the reply is written before the intent is known, so the off-topic redirect and the question preface cannot be applied, and the planner has to assume the pending answer fills its field. It matched A and B on the Brief patches (12 of 18 in every variant, the same three prompts) and the reply shape, but it was not run through the full scripted checks. It stays on the table as a latency lever if the first-text time proves too slow for users. Usage counts for streamed calls are estimates (4 characters a token, hidden reasoning excluded) because Ollama Cloud streams report no usage.

**Guard policy.** The free code layer (length cap, Unicode normaliser, regex PII redaction, instruction-pattern scan) always runs. The model-based `PromptInjectionDetector` and `PIIDetector` run only when it flags something or the message holds a URL. Measured: running both on every message (D) added about 0.65 s to the median time to first text and roughly doubled the calls (3.0 against 1.67 a turn) and the input tokens (+66%) for the same Brief results. A regex hit on an instruction pattern blocks the message without a model call.

Processors cannot see only the founder's words if the context shares the user message, so the Brief snapshot travels in the per-call `system` message and the founder's message is the only user message; both detectors use `lastMessageOnly`.

The agent has **no tools** in this design. Untrusted site text only ever reaches the extraction step, which also has no tools, so there is nothing for an injected instruction to call.

### 4.2 Finalize (the "everything gets filled" promise)

When the founder continues (button, phrase, or intent), `finalizeBrief` runs:

1. Read the site now if a URL exists and has not been read.
2. Inference step (cheap, or mid tier if the site was unclear): fill every `missing` field from the site and the conversation, set `fieldStatus = inferred`, attach a one-line basis ("from your pricing page").
3. Default objective if none was chosen: **audience discovery** **(call)**; the first report always includes the audience map anyway.
4. Save **Brief v1**. Inferred fields are visibly labelled in the Brief panel and the report, and each can be confirmed or edited later. A later edit creates v2 and offers to refresh the report.
5. Quote the first report (cost service) and **start it automatically** **(call: first report included in the plan; cap it; see open decisions)**.
6. Open the workspace with the report building live; the Guide's last message says what it filled in and what to check.

The founder never lands on an empty dashboard.

## 5. Keeping it cheap

All numbers below are *(guess)* until measured in brick 3.

| Lever | Detail |
|---|---|
| Cheap tier for every turn | Both model calls are small; no strong model anywhere in onboarding |
| No history replay | The model sees the Brief snapshot, the next field and the last 2 to 3 messages; memory keeps about 6 for display and continuity |
| Cache the site read | By normalised URL hash for 24 hours; a retry or a second founder with the same site costs nothing |
| One question at a time | No long structured prompts; short outputs |
| Chips and templates | The goal list and common answers are templates, not generated |
| Hard caps | Soft cap about 12 turns (the Guide offers to continue), hard cap about 20, per-onboarding token ceiling enforced by a processor, per-IP and per-user rate limit, Turnstile for unauthenticated starts |
| Fail cheap | If the model is down, the Guide falls back to a form-style prompt from templates; Continue still works |
| Measure | Cost per onboarding is logged on the run record; target and alert threshold set after brick 3 |

## 6. Safety and trust

| Risk | Control |
|---|---|
| Website text tries to instruct the model | Only the extraction step sees it, inside delimiters, with no tools, after the injection detector (strict, fail-closed) |
| User pastes secrets or personal data | PII detector redacts before the model and before traces; the Brief never stores them |
| The model invents facts about the product | Extraction must quote the page for every field; no quote means `missing`, not a guess |
| Inferred facts look confirmed | `fieldStatus` is set by code, shown in the panel, and carried into the report |
| Someone reads another founder's thread | The gateway checks project ownership; `resourceId` is derived from the session |
| Abuse of free chat for general questions | `off-topic` intent gets one polite redirect, then the chips return; hard turn cap |

## 7. Edge cases (each needs a scripted test)

| Case | Behaviour |
|---|---|
| "Continue" as the first message | Ask nothing; finalize from whatever exists. With no URL and no text, ask once for a link or a sentence, because nothing can be inferred from nothing |
| No website yet | The Guide asks for a one-line description and proceeds the same way |
| Site blocks us or is empty or client-rendered | Say so plainly, ask for a description; never fake a reading |
| Non-English site or message | Reply in the founder's language; Brief stores `languages`; extraction works across languages |
| Several products on one site | Ask which one this project is for (a chip each), once |
| URL is a competitor or a social profile | Treat as input, flag in the panel, confirm with the founder |
| Founder corrects a wrong inference | Patch the field, set it `confirmed` |
| Long answer that fills many fields | Apply all patches in one turn; the panel animates once |
| Founder abandons mid-way | Draft Brief is saved per step; returning resumes; a nudge email is a later, optional feature |
| The database is paused (cold start) | The page load warms it; the first turn shows the typing indicator, never an error |
| Spam, nonsense, repeated characters | Length and rate caps, one redirect, then the form-style fallback |
| Prompt injection in the site or the message | Tripwire: safe reply, nothing applied, counted in the log (never the text) |

## 8. Mastra and UI implementation map

### 8.1 Mastra

| Need | Feature |
|---|---|
| Turn orchestration | `createWorkflow` (`onboardingTurn`) with agent steps; `briefFromSite` as a nested workflow |
| Models | Router strings from a tier function; fallback array on the cheap tier |
| Structured answers | `structuredOutput` with zod for `understand` and `respond` |
| Chat history | `Memory` with `lastMessages`, `resource` = user id, `thread` = onboarding id |
| Guardrails | `UnicodeNormalizer`, `PromptInjectionDetector` (strict), `PIIDetector`, `TokenLimiter` |
| Streaming | `@mastra/ai-sdk` route; custom `data-site-progress`, `data-brief-patch`, `data-chips` parts from step writers |
| Evals | Scripted conversations with deterministic checks plus a binary tone judge (see `02-agent-design.md` section 9) |
| Tracing | Trace per turn; tags only ids, never message text |

Verified in brick 3: an agent step inside a workflow streams its text to the browser when the step does `fullStream.pipeTo(writer)`; custom `data-*` parts go out with `writer.custom` (`transient: true` skips storage); the workflow stream is converted with `toAISdkStream(stream, { from: 'workflow', version: 'v7' })` inside our own Mastra route (not `workflowRoute`, because the route sets identity and caps first). Structured output is used for `understand` and `infer` only; the streamed `respond` is plain text.

### 8.2 UI (shadcn, already set up)

`docs/stack.md` records that shadcn (`base-nova`, Base UI) is installed with components in `src/components/shadcn/` and tokens mapped to the Wisentry palette. **Do not re-run `shadcn init`.** Add components with `npx shadcn@latest add`, then check imports use `@/lib/utils`.

| UI part | Component |
|---|---|
| Layout | `resizable` or plain grid; `sheet` for the mobile Brief |
| Message list | `scroll-area`; own message and chip components (shadcn has no chat primitives) |
| Chips | `button` (small, outline variant), keyboard focusable |
| Input | `textarea` / `input-group` with a send button |
| Brief panel | `card`, `badge` (status), `progress` (the "2 of 6" line), `collapsible` for sections, inline edit with `input` |
| Loading | `skeleton`, streamed checklist for site reading |
| Feedback | `sonner` toasts, `tooltip` for the status chips |
| Chat state | AI SDK UI `useChat` (`@ai-sdk/react`) with a `DefaultChatTransport` to the gateway route; match `@mastra/ai-sdk` `version` to the installed `ai` major |

Accessibility: the message list is an `aria-live="polite"` region; focus returns to the input after a chip tap; chips are reachable by keyboard; the Continue button has a stable label; reduced motion disables panel animations.

## 9. Measures

| Event (via `src/lib/track.ts`, currently a no-op hook) | Why |
|---|---|
| `onboarding_started`, `url_submitted`, `brief_confirmed`, `continue_clicked`, `first_report_started` | Funnel |
| Turns to continue, fields filled by founder vs inferred, edits after finalize | Is the inference good enough? |
| Time to first useful insight, onboarding cost, error and fallback rate | Product brief metrics and G3 |

## 10. Acceptance (the brick 3 exit check, in `04-build-order.md`)

1. URL in, correct Brief draft shown in under about 20 seconds for 8 of 10 test sites, with the progress checklist visible meanwhile.
2. "Continue" at turn 1, 3 and 8 all reach a complete Brief v1 with inferred fields labelled.
3. No scripted conversation produces a repeated question, an invented field or an applied injection.
4. Cost per onboarding measured and under the cap set in brick 3.
5. Works at 375px, with keyboard only, with reduced motion, and after a database cold start.
