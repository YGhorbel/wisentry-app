import { plog, timeStage } from "../profile";
import { z } from "zod";
import { BriefSchema, emptyBrief, type Brief } from "../brief/schema";
import type { BriefService } from "../brief/service";
import type { BriefFromSiteResult } from "../brief/workflow";
import { logFailure } from "../brief/log";
import type { InferOutcome, RespondHandle, UnderstandOutcome, Usage } from "./agents";
import type { SpendDeps } from "../spend/project-budget";
import { chargeOnboarding } from "./charge";
import { chipsFor } from "./chips";
import { guardMessage, isContinuePhrase } from "./detect";
import { BUSY_PART, BUSY_REPLY, isBusyCause, replyFilter } from "./busy";
import { templateReply } from "./fallback";
import { applyInferred, applyPatch, cleanEditValue, confirmSite, rejectSite } from "./patch";
import { essentialsDone, plan as planTurn, recordPlan, type Plan } from "./planner";
import { inferContext, respondContext, understandContext, type Turn } from "./prompts";
import { DEFAULT_OBJECTIVE, ONBOARDING_LIMITS, PANEL_FIELDS, PATCH_FIELDS, PlanSchema, RecordSchema, planField, threadIdFor, type Chip, type Intent, type OnboardingRecord, type PatchField, type TurnInput } from "./schema";
import { StaleRecordError, type OnboardingStore } from "./store";
import type { Transcript } from "./transcript";
import type { ProjectStore } from "../projects/store";
import { CLASS_LABEL } from "./chips";

/** `wfRunId` is the Mastra run id of the turn, written on its spend events (H18); absent outside a workflow. */
export type Ctx = { userId: string; projectId: string; wfRunId?: string };

/** Where a turn writes its output: reply text as it is produced, and typed data parts for the panel, chips and progress. */
export type Emit = {
  text(delta: string): Promise<void> | void;
  data(type: `data-${string}`, data: unknown, opts?: { transient?: boolean }): Promise<void> | void;
  /** When set (inside a workflow step), the reply is piped from the model's stream into this writer instead of going through `text`. */
  pipe?: WritableStream<unknown>;
  /** Fires when the founder has gone (request closed) or the run is cancelled: model calls started for this turn should stop. */
  signal?: AbortSignal;
};
export const silentEmit: Emit = { text() {}, data() {} };

export type TurnDeps = {
  briefs: BriefService;
  store: OnboardingStore;
  transcript: Transcript;
  /** `onDraft` fires once the first Brief version is saved, before suggestions exist; the promise resolves when the whole read is done. */
  readSite(projectId: string, url: string, onStep?: (name: string) => void, onDraft?: (brief: Brief) => void, signal?: AbortSignal): Promise<BriefFromSiteResult>;
  /** `guarded` runs the model-based injection and PII detectors; `plain` does not. */
  understand: { plain: UnderstandFn; guarded: UnderstandFn };
  respond: RespondFn | null;
  infer: InferFn;
  /** "conditional": detectors run only when the free layer flags the message or it holds a URL. "always": every message. */
  guardPolicy: "conditional" | "always";
  /** The monthly spend record (P07). Each understanding, reply and inference call is charged to the project; a refusal falls back to the template path. */
  spend?: SpendDeps;
  /** C4: where the business class lives. Given, onboarding cannot finish until the founder confirms a class; absent, the class step is off. */
  projects?: Pick<ProjectStore, "businessClass" | "setClass">;
  clock?: () => Date;
  /** A3: called once, when this turn finalizes the Brief (after the record is saved). Starts the first run; a failure is logged, never shown. */
  onFinalized?: (projectId: string) => Promise<void>;
};
export type UnderstandFn = (i: { message: string; context: string }) => Promise<UnderstandOutcome>;
export type RespondFn = (i: { message: string; context: string; signal?: AbortSignal }) => Promise<RespondHandle>;
export type InferFn = (i: { context: string }) => Promise<InferOutcome>;

export type PanelField = { field: PatchField; status: Brief["product"]["status"]; value?: string | string[]; basis?: string };
export type PanelState = { fields: PanelField[]; filled: number; total: number; essentialsDone: boolean; version: number; finalized: boolean; notice?: "suggestions_unavailable" };

export type TurnResult = {
  reply: string;
  chips: Chip[];
  plan: Plan;
  panel: PanelState;
  record: OnboardingRecord;
  finalized: boolean;
  blocked: boolean;
  /** No model answered (understanding or reply): the turn said "the AI is busy" and asked nothing. */
  busy: boolean;
  usage: Usage;
};

export function panelState(brief: Brief, record: OnboardingRecord): PanelState {
  const fields = PATCH_FIELDS.map((f) => ({ field: f, status: brief[f].status, value: brief[f].value as string | string[] | undefined, ...(brief[f].basis ? { basis: brief[f].basis } : {}) }));
  return { fields, filled: PANEL_FIELDS.filter((f) => brief[f].status !== "missing").length, total: PANEL_FIELDS.length, essentialsDone: essentialsDone(brief), version: brief.version, finalized: record.status === "finalized" };
}

const SITE_STEP_LABELS: Record<string, string> = { fetchAndClean: "Fetching the page", injectionCheck: "Checking it is safe to read", extract: "Reading what it says", suggestSources: "Finding communities and keywords" };

/** A site draft only fills what is still unknown or guessed; anything the founder said or already confirmed stays. */
export function mergeSite(current: Brief, site: Brief): Brief {
  const out = { ...current, sourceUrl: site.sourceUrl, fetchedAt: site.fetchedAt, pageLanguage: site.pageLanguage, createdBy: "guide" as const } as Record<string, unknown>;
  for (const f of PATCH_FIELDS) {
    const c = current[f];
    if ((c.status === "missing" || c.status === "inferred") && site[f].status !== "missing") out[f] = site[f];
  }
  return out as Brief;
}

const addUsage = (a: Usage, b?: Usage): Usage => ({ inputTokens: a.inputTokens + (b?.inputTokens ?? 0), outputTokens: a.outputTokens + (b?.outputTokens ?? 0) });
const ACTION_LABEL = { confirm_site: "Yes, that's right", reject_site: "Not quite", skip: "Skip this" } as const;

const SAFE_BLOCK = "I can't use that message. Tell me about your product in your own words instead.";
const TOO_LONG = "That is too long for one message. A few sentences are enough.";

const unchanged = (a: Brief, b: Brief) => JSON.stringify(a) === JSON.stringify(b);
const sameContent = (a: Brief, b: Brief) => unchanged({ ...a, version: 0 }, { ...b, version: 0 });

/** Late site tokens are bookkeeping: if another turn saved the record meanwhile, add to its copy instead of failing the stream. */
async function saveLateUsage(deps: TurnDeps, ctx: Ctx, record: OnboardingRecord, m: { inputTokens: number; outputTokens: number }): Promise<OnboardingRecord> {
  const bump = (r: OnboardingRecord): OnboardingRecord => ({ ...r, inputTokens: r.inputTokens + m.inputTokens, outputTokens: r.outputTokens + m.outputTokens, rev: r.rev + 1 });
  try {
    const next = bump(record);
    await deps.store.save(next);
    return next;
  } catch (e) {
    if (!(e instanceof StaleRecordError)) throw e;
    const fresh = bump(await deps.store.getOrCreate(ctx.projectId, threadIdFor(ctx.projectId)));
    await deps.store.save(fresh);
    return fresh;
  }
}

/** Start from the newest saved version and apply only what this turn changed relative to the version it started from. */
export function rebase(baseline: Brief, mine: Brief, latest: Brief): Brief {
  const out = { ...latest } as Record<string, unknown>;
  for (const k of Object.keys(mine) as Array<keyof Brief>) {
    if (k === "projectId" || k === "version") continue;
    if (JSON.stringify(mine[k]) !== JSON.stringify(baseline[k])) out[k] = mine[k];
  }
  return out as Brief;
}

/** Site reads whose suggestions are still on their way, per project. Taken by `completeTurn`, which holds the stream open for them. */
const lateSite = new Map<string, Promise<BriefFromSiteResult | null>>();

export const PreparedSchema = z.object({
  record: RecordSchema,
  brief: BriefSchema,
  /** What is already saved, so a turn that changed nothing saves no new version. */
  baseline: BriefSchema,
  plan: PlanSchema,
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string() })),
  usage: z.object({ inputTokens: z.number(), outputTokens: z.number() }),
  userLabel: z.string().optional(),
  blockedReply: z.string().optional(),
  /** Understanding failed because no model answered: the reply says so and nothing is asked (busy.ts). */
  busy: z.boolean().optional(),
  alreadyFinal: z.boolean(),
});
export type Prepared = z.infer<typeof PreparedSchema>;

/** Phase 1: everything up to the plan. Guards, site read, understanding, applying the patch. Nothing is saved yet. */
export async function prepareTurn(deps: TurnDeps, ctx: Ctx, input: TurnInput, emit: Emit = silentEmit): Promise<Prepared> {
  plog("turn.start");
  lateSite.delete(ctx.projectId); // an entry left by a turn that failed before completing must not block this one
  const threadId = threadIdFor(ctx.projectId);
  let record = await deps.store.getOrCreate(ctx.projectId, threadId);
  const stored = await deps.briefs.latest(ctx.projectId);
  const startBrief: Brief = stored ?? emptyBrief({ projectId: ctx.projectId, createdBy: "guide" });
  const history: Turn[] = await deps.transcript.recent(threadId, ctx.userId, ONBOARDING_LIMITS.historyForPrompt);
  plog("turn.dbReads");
  let usage: Usage = { inputTokens: 0, outputTokens: 0 };

  if (record.status === "finalized") return { record, brief: startBrief, baseline: startBrief, plan: { action: "finalize", template: true }, history, usage, alreadyFinal: true };

  let brief = startBrief;
  let baseline = startBrief; // what is already saved
  let intent: Intent = "answer";
  let hasPatch = false;
  let userLabel: string | undefined;
  let blockedReply: string | undefined;
  let forceTemplate = false;
  let busy = false;
  const isMessage = "message" in input;
  const isContinue = "continue" in input;
  // Over the turn cap or the token ceiling: no more model calls for messages. Continue, chips and edits still work.
  const pastHardCap = record.turns >= ONBOARDING_LIMITS.hardTurns || record.inputTokens + record.outputTokens >= ONBOARDING_LIMITS.tokenCeiling;
  if (!isContinue) record = { ...record, turns: record.turns + 1 };

  if (isContinue) {
    intent = "continue";
    userLabel = "Continue";
  } else if ("action" in input && input.action === "confirm_class") {
    userLabel = CLASS_LABEL[input.class];
    // Only a project with no class takes one here; a later change goes through the inbox (POST /projects/class). setClass logs the decision row.
    if (deps.projects && (await deps.projects.businessClass(ctx.projectId)) === null) await deps.projects.setClass(ctx.projectId, input.class, (deps.clock ?? (() => new Date()))());
    if (record.classGate) intent = "continue"; // the finish this class held back goes ahead now
  } else if ("action" in input) {
    userLabel = ACTION_LABEL[input.action];
    if (input.action === "confirm_site") brief = confirmSite(brief);
    if (input.action === "reject_site") { brief = rejectSite(brief); record = { ...record, asked: { ...record.asked, product: 0 } }; }
  } else if ("edit" in input) {
    const value = cleanEditValue(input.edit.value);
    if (value === null) {
      record = { ...record, injectionBlocks: record.injectionBlocks + 1 };
      blockedReply = SAFE_BLOCK;
    } else {
      const r = applyPatch(brief, { [input.edit.field]: value } as never);
      brief = r.brief;
      hasPatch = r.applied.length > 0;
      userLabel = Array.isArray(value) ? value.join(", ") : value;
    }
  } else if (isMessage && !pastHardCap) {
    const g = guardMessage(input.message);
    if (!g.ok) {
      blockedReply = g.reason === "too_long" ? TOO_LONG : SAFE_BLOCK;
    } else if (g.injectionIds.length > 0) {
      record = { ...record, injectionBlocks: record.injectionBlocks + 1 };
      logFailure("onboarding.injection", { code: g.injectionIds.join("+") }); // ids of matching patterns only, never the text
      blockedReply = SAFE_BLOCK;
    } else {
      userLabel = g.text;
      const urlOnly = g.url !== null && !/\p{L}/u.test(g.text.replace(/\S*\.\S*/g, "").replace(/https?:\/\/\S+/g, ""));
      if (g.url && !record.siteRead) {
        const staged = await timeStage("turn.readSite", () => readSiteStaged(deps, ctx, g.url!, emit));
        const result = staged.result;
        if (staged.late) lateSite.set(ctx.projectId, staged.late);
        else plog("site.steps", { steps: result.metrics.steps, cached: result.metrics.cached, status: result.status, reason: result.reason });
        record = { ...record, siteRead: true };
        if (result.status === "brief" && result.brief) {
          usage = addUsage(usage, { inputTokens: result.metrics.inputTokens, outputTokens: result.metrics.outputTokens });
          brief = stored ? mergeSite(brief, result.brief) : result.brief;
          if (!stored) baseline = result.brief; // the site workflow already saved this version
          if (staged.late) { plog("turn.draftEmit"); await emit.data("data-brief", panelState(brief, record)); } // the draft is out before the reply is worded
        } else {
          // The site could not be read: say why in plain words and ask for a description. Never fake a reading.
          blockedReply = siteFailureReply(result.reason);
          record = { ...record, siteRead: false };
        }
      }
      if (!blockedReply) {
        if (isContinuePhrase(g.text)) intent = "continue";
        else if (!urlOnly) {
          const useGuard = deps.guardPolicy === "always" || g.needsModelGuard;
          const run = useGuard ? deps.understand.guarded : deps.understand.plain;
          const paid = await chargeOnboarding(deps.spend, ctx.projectId, "understand", () => timeStage("turn.understand", () => run({ message: g.text, context: understandContext(brief, record.lastPlan?.field, history) })), (o) => o.usage, ctx.wfRunId);
          const out: UnderstandOutcome = paid.ok ? paid.value : { kind: "error", cause: paid.reason, usage: { inputTokens: 0, outputTokens: 0 } }; // over the monthly limit: no model call, form-style prompts
          usage = addUsage(usage, out.usage);
          if (out.kind === "tripwire") {
            record = { ...record, injectionBlocks: record.injectionBlocks + 1 };
            blockedReply = SAFE_BLOCK;
          } else if (out.kind === "error") {
            record = { ...record, fallbacks: record.fallbacks + 1 };
            forceTemplate = true; // over the limit or a malformed answer: form-style prompts, Continue still works
            if (paid.ok && isBusyCause(out.cause)) busy = true; // no model answered: say so instead of asking as if understood
          } else {
            intent = out.value.intent;
            if (intent === "off-topic") record = { ...record, offTopic: record.offTopic + 1 };
            if (out.value.briefPatch && (intent === "answer" || intent === "correction" || intent === "question")) {
              const r = applyPatch(brief, out.value.briefPatch, { message: g.text });
              brief = r.brief;
              hasPatch = r.applied.length > 0;
              if (hasPatch && intent === "question") intent = "answer"; // small models call a statement a question; what was stated still counts
              const invented = r.rejected.filter((x) => x.rule !== "empty").length;
              if (invented > 0) record = { ...record, inventedAttempts: record.inventedAttempts + invented };
            }
          }
        }
      }
    }
  }

  // The plan: code only. No class yet means no finish (C4).
  const classPending = deps.projects ? (await deps.projects.businessClass(ctx.projectId)) === null : false;
  let thePlan: Plan;
  if (blockedReply) {
    thePlan = { ...planTurn({ brief, record, intent: "answer", hasPatch: false, classPending }), preface: undefined, template: true };
  } else if (isMessage && pastHardCap) {
    thePlan = { action: "hardCap", template: true };
  } else {
    thePlan = planTurn({ brief, record, intent, hasPatch, classPending });
    if (forceTemplate) thePlan = { ...thePlan, template: true };
  }
  if (!busy) { // a busy turn asks nothing, so the plan is not counted as asked
    record = recordPlan(record, thePlan);
    record = { ...record, lastPlan: { action: thePlan.action, field: planField(thePlan) } };
  }
  return { record, brief, baseline, plan: JSON.parse(JSON.stringify(thePlan)) as Plan, history, usage, userLabel, blockedReply, ...(busy ? { busy } : {}), alreadyFinal: false };
}

/** Phase 2: word the reply, finalize if planned, save, and publish the panel and chips. */
export async function completeTurn(deps: TurnDeps, ctx: Ctx, p: Prepared, emit: Emit = silentEmit): Promise<TurnResult> {
  const threadId = threadIdFor(ctx.projectId);
  const late = lateSite.get(ctx.projectId);
  lateSite.delete(ctx.projectId);
  let { record, brief, usage } = p;
  const thePlan = p.plan;
  if (p.alreadyFinal) {
    return { reply: "Your Brief is saved. Continue to the workspace to edit it.", chips: [], plan: thePlan, panel: panelState(brief, record), record, finalized: true, blocked: false, busy: false, usage };
  }

  let reply: string;
  let finalized = false;
  let busy = p.busy === true;
  if (busy) {
    reply = BUSY_REPLY;
    await emit.text(reply);
  } else if (thePlan.action === "finalize") {
    const fin = await finalizeBrief(deps, ctx, brief, record, p.history);
    brief = fin.brief;
    usage = addUsage(usage, fin.usage);
    reply = fin.reply;
    finalized = true;
    await emit.text(reply);
  } else if (p.blockedReply) {
    reply = `${p.blockedReply} ${templateReply({ ...thePlan, preface: undefined }, brief)}`.trim();
    await emit.text(reply);
  } else if (thePlan.template || !deps.respond) {
    reply = templateReply(thePlan, brief);
    await emit.text(reply);
  } else {
    const respond = deps.respond;
    const paid = await chargeOnboarding(deps.spend, ctx.projectId, "respond", () => timeStage("turn.respond", () => wordReply(respond, thePlan, brief, p.history, emit, p.userLabel)), (x) => x.usage, ctx.wfRunId);
    if (paid.ok) {
      reply = paid.value.reply;
      usage = addUsage(usage, paid.value.usage);
      if (paid.value.fellBack) record = { ...record, fallbacks: record.fallbacks + 1 };
      busy = paid.value.busy;
    } else {
      reply = templateReply(thePlan, brief); // over the monthly limit: the fixed text, no model call
      await emit.text(reply);
      record = { ...record, fallbacks: record.fallbacks + 1 };
    }
  }

  // Save order: Brief first (extra versions are harmless), then the record (its revision check is the per-founder lock).
  // Something else may have saved a version since this turn started (late suggestions, a panel edit): keep it, change only what this turn changed.
  const latest = await deps.briefs.latest(ctx.projectId);
  const ref = latest && latest.version > p.baseline.version ? latest : p.baseline;
  if (ref !== p.baseline) brief = rebase(p.baseline, brief, ref);
  if (sameContent(brief, ref)) brief = ref;
  else {
    const mine = brief;
    const save = (b: Brief) => deps.briefs.appendVersion({ ...b, createdBy: finalized ? "inference" : b.createdBy });
    try {
      brief = await save(mine);
    } catch (e) {
      if ((e as { code?: unknown } | null)?.code !== "23505") throw e;
      // Late suggestions landed between the read and the append: rebase onto them once and try again.
      const again = (await deps.briefs.latest(ctx.projectId)) ?? ref;
      brief = await save(rebase(ref, mine, again));
    }
  }
  record = { ...record, inputTokens: record.inputTokens + usage.inputTokens, outputTokens: record.outputTokens + usage.outputTokens, rev: record.rev + 1, ...(finalized ? { status: "finalized" as const, finalBriefVersion: brief.version } : {}) };
  await deps.store.save(record);
  if (!busy) { // a busy turn is resent by the founder's retry: storing it would repeat the message in the history
    if (p.userLabel) await deps.transcript.append(threadId, ctx.userId, "user", p.userLabel);
    await deps.transcript.append(threadId, ctx.userId, "assistant", reply);
  }

  const chips = finalized || busy ? [] : chipsFor(thePlan, brief);
  const panel = panelState(brief, record);
  plog("turn.briefEmit");
  await emit.data("data-brief", panel);
  await emit.data("data-chips", chips);
  if (busy) await emit.data(BUSY_PART, { retry: true });
  plog("turn.end");
  if (finalized && deps.onFinalized) { try { await deps.onFinalized(ctx.projectId); } catch (e) { logFailure("onboarding.firstRun", e); } }
  if (finalized) await emit.data("data-onboarding-done", { briefVersion: brief.version });
  if (late) {
    // The reply, Brief and record are saved: a failure here (usage bookkeeping, the final read) is logged, never shown as a failed turn.
    try {
    const done = await late;
    if (done) {
      plog("site.steps", { steps: done.metrics.steps, cached: done.metrics.cached, status: done.status, reason: done.reason });
      usage = addUsage(usage, { inputTokens: done.metrics.inputTokens, outputTokens: done.metrics.outputTokens });
      record = await saveLateUsage(deps, ctx, record, done.metrics);
    }
    await emit.data("data-site-progress", { steps: Object.values(SITE_STEP_LABELS).map((label) => ({ label, state: "done" })) }, { transient: true });
    const newest = await deps.briefs.latest(ctx.projectId);
    // A read that finished without suggestions (model failure, timeout, or the read itself failing) says so in the panel instead of leaving the field blank.
    const failed = late !== undefined && (done === null || (done?.metrics.failureCause ?? "").startsWith("suggest:"));
    const moved = !!newest && newest.version > brief.version;
    if (moved) brief = newest!;
    if (failed || moved) await emit.data("data-brief", { ...panelState(brief, record), ...(failed ? { notice: "suggestions_unavailable" as const } : {}) });
    plog("turn.suggestionsEmit");
    } catch (e) { logFailure("onboarding.late", e); }
  }
  return { reply, chips, plan: thePlan, panel, record, finalized, blocked: p.blockedReply !== undefined, busy, usage };
}

/** One onboarding turn. Code decides everything; the model understands the message and words the reply. */
export async function runTurn(deps: TurnDeps, ctx: Ctx, input: TurnInput, emit: Emit = silentEmit): Promise<TurnResult> {
  return completeTurn(deps, ctx, await prepareTurn(deps, ctx, input, emit), emit);
}

async function wordReply(respond: RespondFn, p: Plan, brief: Brief, history: Turn[], emit: Emit, latest?: string): Promise<{ reply: string; usage: Usage; fellBack: boolean; busy: boolean }> {
  let streamed = "";
  try {
    const h = await respond({ message: "Write the Guide's next message.", context: respondContext(brief, p, history, latest), signal: emit.signal });
    let streamError: () => unknown = () => undefined;
    if (emit.pipe) {
      // A failing model stream must not abort the step writer, and its error parts must not reach it (they fail the workflow): the busy or fallback text and the panel still have to reach the founder.
      const f = replyFilter((d) => { streamed += d; });
      streamError = f.error;
      await h.fullStream.pipeThrough(f.stream).pipeTo(emit.pipe, { preventClose: true, preventAbort: true });
    } else for await (const d of h.textStream) { streamed += d; await emit.text(d); }
    const text = (await h.text).trim() || streamed.trim();
    if (!text) throw streamError() ?? new Error("empty reply");
    return { reply: text, usage: await h.usage, fellBack: false, busy: false };
  } catch (e) {
    logFailure("onboarding.respond", e);
    const none = { inputTokens: 0, outputTokens: 0 };
    // Nothing reached the founder: no model answered, so say the AI is busy (busy.ts). If part of a reply was streamed, the template finishes it.
    if (!streamed.trim()) { await emit.text(BUSY_REPLY); return { reply: BUSY_REPLY, usage: none, fellBack: true, busy: true }; }
    const t = templateReply(p, brief);
    await emit.text(` ${t}`);
    return { reply: `${streamed} ${t}`, usage: none, fellBack: true, busy: false };
  }
}

/**
 * Reads the site and returns as soon as the first Brief version exists. Suggestions finish in the background (`late`); the caller
 * keeps the stream open for them. A reader that never reports a draft (or fails first) is simply awaited to the end.
 */
async function readSiteStaged(deps: TurnDeps, ctx: Ctx, url: string, emit: Emit): Promise<{ result: BriefFromSiteResult; late?: Promise<BriefFromSiteResult | null> }> {
  const done: string[] = [];
  const show = (state: (label: string) => "done" | "pending") => emit.data("data-site-progress", { steps: Object.values(SITE_STEP_LABELS).map((label) => ({ label, state: state(label) })) }, { transient: true });
  await show(() => "pending");
  const mark = async (stepId: string) => {
    const label = SITE_STEP_LABELS[stepId];
    if (!label || done.includes(label)) return;
    done.push(label);
    await show((l) => (done.includes(l) ? "done" : "pending"));
  };
  const pending: Promise<void>[] = [];
  let onDraft: (b: Brief) => void = () => {};
  const draft = new Promise<Brief>((r) => { onDraft = r; });
  const full = deps.readSite(ctx.projectId, url, (id) => { pending.push(mark(id)); }, onDraft, emit.signal);
  const first = await Promise.race([draft.then((brief) => ({ brief })), full.then((result) => ({ result }))]);
  if ("result" in first) {
    await Promise.all(pending);
    for (const st of first.result.metrics.steps) await mark(st.name);
    return { result: first.result };
  }
  await Promise.all(pending);
  const result: BriefFromSiteResult = { status: "brief", brief: first.brief, metrics: { steps: [], cached: false, jsShell: false, invented: [], inputTokens: 0, outputTokens: 0 } };
  const late = full.catch((e) => { logFailure("onboarding.suggestions", e); return null; });
  return { result, late };
}

function siteFailureReply(reason?: string): string {
  switch (reason) {
    case "js_shell": case "empty_page": case "nothing_found": return "I could not read much from that page. Describe what you are building in a sentence and I will take it from there.";
    case "timeout": return "That page is taking too long to read. Describe what you are building in a sentence and I will take it from there.";
    case "injection_suspected": return "I could not use that page. Describe what you are building in a sentence and I will take it from there.";
    default: return "I could not open that page. Describe what you are building in a sentence and I will take it from there.";
  }
}

const FIELD_NAMES: Record<string, string> = { product: "product", oneLiner: "one-line description", audience: "audience", problem: "problem", competitors: "competitors", targetCommunities: "communities", keywords: "keywords", negativeKeywords: "words to exclude", languages: "languages", countries: "countries", objective: "goal" };

/** Fills what is still missing, labels it inferred, saves the Brief and closes the onboarding. */
export async function finalizeBrief(deps: TurnDeps, ctx: Ctx, brief: Brief, record: OnboardingRecord, history: Turn[]): Promise<{ brief: Brief; record: OnboardingRecord; reply: string; usage: Usage }> {
  let usage: Usage = { inputTokens: 0, outputTokens: 0 };
  let out = brief;
  const filled: PatchField[] = [];
  const hasInput = brief.sourceUrl !== undefined || (["product", "oneLiner", "audience", "problem"] as const).some((f) => brief[f].status !== "missing");
  if (hasInput) {
    const paid = await chargeOnboarding(deps.spend, ctx.projectId, "infer", () => deps.infer({ context: inferContext(brief, history) }), (o) => o.usage, ctx.wfRunId);
    const inf = paid.ok ? paid.value : undefined; // over the monthly limit: nothing is inferred, the default goal still fills in below
    if (inf) usage = addUsage(usage, inf.usage);
    if (inf?.kind === "ok") {
      const r = applyInferred(brief, inf.value);
      out = r.brief;
      filled.push(...r.filled);
    }
  }
  if (out.objective.status === "missing") {
    out = { ...out, objective: { status: "inferred", value: DEFAULT_OBJECTIVE, confidence: 0.5, basis: "default goal" }, createdBy: "inference" };
    filled.push("objective");
  }
  const names = filled.map((f) => FIELD_NAMES[f] ?? f);
  const reply = names.length
    ? `I filled in ${names.slice(0, 4).join(", ")}${names.length > 4 ? " and more" : ""} from what I could see and what you told me. They are marked as inferred: check them and change anything that is off.`
    : "Your Brief is saved. Check it and change anything that is off.";
  return { brief: out, record, reply, usage };
}

/** Everything a returning founder needs: the panel, the last messages, and the chips for the question still open. */
export async function loadState(deps: TurnDeps, ctx: Ctx): Promise<{ panel: PanelState; messages: Turn[]; chips: Chip[] }> {
  const threadId = threadIdFor(ctx.projectId);
  const record = await deps.store.getOrCreate(ctx.projectId, threadId);
  const brief = (await deps.briefs.latest(ctx.projectId)) ?? emptyBrief({ projectId: ctx.projectId, createdBy: "guide" });
  const messages = await deps.transcript.recent(threadId, ctx.userId, 6);
  const lp = record.lastPlan;
  const classAnswered = lp?.action === "confirmClass" && (!deps.projects || (await deps.projects.businessClass(ctx.projectId)) !== null);
  const chips = record.status === "finalized" || !lp || classAnswered ? [] : chipsFor((lp.action === "ask" && lp.field ? { action: "ask", field: lp.field } : { action: lp.action === "ask" ? "offerContinue" : lp.action }) as never, brief);
  return { panel: panelState(brief, record), messages, chips };
}

/** Inline edit from the Brief panel. No model, not counted as a chat turn. Editing after finalize creates the next version. */
export async function editBrief(deps: TurnDeps, ctx: Ctx, edit: { field: PatchField; value: string | string[] }): Promise<PanelState> {
  const record = await deps.store.getOrCreate(ctx.projectId, threadIdFor(ctx.projectId));
  const current = (await deps.briefs.latest(ctx.projectId)) ?? emptyBrief({ projectId: ctx.projectId, createdBy: "guide" });
  const value = cleanEditValue(edit.value);
  const r = value === null ? { brief: current, applied: [] as PatchField[] } : applyPatch(current, { [edit.field]: value } as never);
  if (r.applied.length === 0) return panelState(current, record);
  return panelState(await deps.briefs.appendVersion(r.brief), record);
}
