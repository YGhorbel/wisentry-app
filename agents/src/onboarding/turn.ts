import { z } from "zod";
import { BriefSchema, emptyBrief, type Brief } from "../brief/schema";
import type { BriefService } from "../brief/service";
import type { BriefFromSiteResult } from "../brief/workflow";
import { logFailure } from "../brief/log";
import type { InferOutcome, RespondHandle, UnderstandOutcome, Usage } from "./agents";
import { chipsFor } from "./chips";
import { guardMessage, isContinuePhrase } from "./detect";
import { templateReply } from "./fallback";
import { applyInferred, applyPatch, cleanEditValue, confirmSite, rejectSite } from "./patch";
import { essentialsDone, plan as planTurn, recordPlan, type Plan } from "./planner";
import { inferContext, respondContext, understandContext, type Turn } from "./prompts";
import { DEFAULT_OBJECTIVE, ONBOARDING_LIMITS, PANEL_FIELDS, PATCH_FIELDS, PlanSchema, RecordSchema, planField, threadIdFor, type Chip, type Intent, type OnboardingRecord, type PatchField, type TurnInput } from "./schema";
import type { OnboardingStore } from "./store";
import type { Transcript } from "./transcript";

export type Ctx = { userId: string; projectId: string };

/** Where a turn writes its output: reply text as it is produced, and typed data parts for the panel, chips and progress. */
export type Emit = {
  text(delta: string): Promise<void> | void;
  data(type: `data-${string}`, data: unknown, opts?: { transient?: boolean }): Promise<void> | void;
  /** When set (inside a workflow step), the reply is piped from the model's stream into this writer instead of going through `text`. */
  pipe?: WritableStream<unknown>;
};
export const silentEmit: Emit = { text() {}, data() {} };

export type TurnDeps = {
  briefs: BriefService;
  store: OnboardingStore;
  transcript: Transcript;
  readSite(projectId: string, url: string, onStep?: (name: string) => void): Promise<BriefFromSiteResult>;
  /** `guarded` runs the model-based injection and PII detectors; `plain` does not. */
  understand: { plain: UnderstandFn; guarded: UnderstandFn };
  respond: RespondFn | null;
  infer: InferFn;
  /** "conditional": detectors run only when the free layer flags the message or it holds a URL. "always": every message. */
  guardPolicy: "conditional" | "always";
};
export type UnderstandFn = (i: { message: string; context: string }) => Promise<UnderstandOutcome>;
export type RespondFn = (i: { message: string; context: string }) => Promise<RespondHandle>;
export type InferFn = (i: { context: string }) => Promise<InferOutcome>;

export type PanelField = { field: PatchField; status: Brief["product"]["status"]; value?: string | string[]; basis?: string };
export type PanelState = { fields: PanelField[]; filled: number; total: number; essentialsDone: boolean; version: number; finalized: boolean };

export type TurnResult = {
  reply: string;
  chips: Chip[];
  plan: Plan;
  panel: PanelState;
  record: OnboardingRecord;
  finalized: boolean;
  blocked: boolean;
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
  alreadyFinal: z.boolean(),
});
export type Prepared = z.infer<typeof PreparedSchema>;

/** Phase 1: everything up to the plan. Guards, site read, understanding, applying the patch. Nothing is saved yet. */
export async function prepareTurn(deps: TurnDeps, ctx: Ctx, input: TurnInput, emit: Emit = silentEmit): Promise<Prepared> {
  const threadId = threadIdFor(ctx.projectId);
  let record = await deps.store.getOrCreate(ctx.projectId, threadId);
  const stored = await deps.briefs.latest(ctx.projectId);
  const startBrief: Brief = stored ?? emptyBrief({ projectId: ctx.projectId, createdBy: "guide" });
  const history: Turn[] = await deps.transcript.recent(threadId, ctx.userId, ONBOARDING_LIMITS.historyForPrompt);
  let usage: Usage = { inputTokens: 0, outputTokens: 0 };

  if (record.status === "finalized") return { record, brief: startBrief, baseline: startBrief, plan: { action: "finalize", template: true }, history, usage, alreadyFinal: true };

  let brief = startBrief;
  let baseline = startBrief; // what is already saved
  let intent: Intent = "answer";
  let hasPatch = false;
  let userLabel: string | undefined;
  let blockedReply: string | undefined;
  let forceTemplate = false;
  const isMessage = "message" in input;
  const isContinue = "continue" in input;
  // Over the turn cap or the token ceiling: no more model calls for messages. Continue, chips and edits still work.
  const pastHardCap = record.turns >= ONBOARDING_LIMITS.hardTurns || record.inputTokens + record.outputTokens >= ONBOARDING_LIMITS.tokenCeiling;
  if (!isContinue) record = { ...record, turns: record.turns + 1 };

  if (isContinue) {
    intent = "continue";
    userLabel = "Continue";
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
        const result = await readSiteWithProgress(deps, ctx, g.url, emit);
        record = { ...record, siteRead: true };
        if (result.status === "brief" && result.brief) {
          usage = addUsage(usage, { inputTokens: result.metrics.inputTokens, outputTokens: result.metrics.outputTokens });
          brief = stored ? mergeSite(brief, result.brief) : result.brief;
          if (!stored) baseline = result.brief; // the site workflow already saved this version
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
          const out = await (useGuard ? deps.understand.guarded : deps.understand.plain)({ message: g.text, context: understandContext(brief, record.lastPlan?.field, history) });
          usage = addUsage(usage, out.usage);
          if (out.kind === "tripwire") {
            record = { ...record, injectionBlocks: record.injectionBlocks + 1 };
            blockedReply = SAFE_BLOCK;
          } else if (out.kind === "error") {
            record = { ...record, fallbacks: record.fallbacks + 1 };
            forceTemplate = true; // model unavailable: form-style prompts, Continue still works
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

  // The plan: code only.
  let thePlan: Plan;
  if (blockedReply) {
    thePlan = { ...planTurn({ brief, record, intent: "answer", hasPatch: false }), preface: undefined, template: true };
  } else if (isMessage && pastHardCap) {
    thePlan = { action: "hardCap", template: true };
  } else {
    thePlan = planTurn({ brief, record, intent, hasPatch });
    if (forceTemplate) thePlan = { ...thePlan, template: true };
  }
  record = recordPlan(record, thePlan);
  record = { ...record, lastPlan: { action: thePlan.action, field: planField(thePlan) } };
  return { record, brief, baseline, plan: JSON.parse(JSON.stringify(thePlan)) as Plan, history, usage, userLabel, blockedReply, alreadyFinal: false };
}

/** Phase 2: word the reply, finalize if planned, save, and publish the panel and chips. */
export async function completeTurn(deps: TurnDeps, ctx: Ctx, p: Prepared, emit: Emit = silentEmit): Promise<TurnResult> {
  const threadId = threadIdFor(ctx.projectId);
  let { record, brief, usage } = p;
  const thePlan = p.plan;
  if (p.alreadyFinal) {
    return { reply: "Your Brief is saved. Continue to the workspace to edit it.", chips: [], plan: thePlan, panel: panelState(brief, record), record, finalized: true, blocked: false, usage };
  }

  let reply: string;
  let finalized = false;
  if (thePlan.action === "finalize") {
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
    const r = await wordReply(deps.respond, thePlan, brief, p.history, emit, p.userLabel);
    reply = r.reply;
    usage = addUsage(usage, r.usage);
    if (r.fellBack) record = { ...record, fallbacks: record.fallbacks + 1 };
  }

  // Save order: Brief first (extra versions are harmless), then the record (its revision check is the per-founder lock).
  if (!unchanged(brief, p.baseline)) brief = await deps.briefs.appendVersion({ ...brief, createdBy: finalized ? "inference" : brief.createdBy });
  record = { ...record, inputTokens: record.inputTokens + usage.inputTokens, outputTokens: record.outputTokens + usage.outputTokens, rev: record.rev + 1, ...(finalized ? { status: "finalized" as const, finalBriefVersion: brief.version } : {}) };
  await deps.store.save(record);
  if (p.userLabel) await deps.transcript.append(threadId, ctx.userId, "user", p.userLabel);
  await deps.transcript.append(threadId, ctx.userId, "assistant", reply);

  const chips = finalized ? [] : chipsFor(thePlan, brief);
  const panel = panelState(brief, record);
  await emit.data("data-brief", panel);
  await emit.data("data-chips", chips);
  if (finalized) await emit.data("data-onboarding-done", { briefVersion: brief.version });
  return { reply, chips, plan: thePlan, panel, record, finalized, blocked: p.blockedReply !== undefined, usage };
}

/** One onboarding turn. Code decides everything; the model understands the message and words the reply. */
export async function runTurn(deps: TurnDeps, ctx: Ctx, input: TurnInput, emit: Emit = silentEmit): Promise<TurnResult> {
  return completeTurn(deps, ctx, await prepareTurn(deps, ctx, input, emit), emit);
}

async function wordReply(respond: RespondFn, p: Plan, brief: Brief, history: Turn[], emit: Emit, latest?: string): Promise<{ reply: string; usage: Usage; fellBack: boolean }> {
  let streamed = "";
  try {
    const h = await respond({ message: "Write the Guide's next message.", context: respondContext(brief, p, history, latest) });
    if (emit.pipe) await h.fullStream.pipeTo(emit.pipe, { preventClose: true });
    else for await (const d of h.textStream) { streamed += d; await emit.text(d); }
    const text = (await h.text).trim() || streamed.trim();
    if (!text) throw new Error("empty reply");
    return { reply: text, usage: await h.usage, fellBack: false };
  } catch (e) {
    logFailure("onboarding.respond", e);
    // Nothing reached the founder yet: the template replaces the model. If part of a reply was streamed, the template follows it.
    const t = templateReply(p, brief);
    await emit.text(streamed ? ` ${t}` : t);
    return { reply: streamed ? `${streamed} ${t}` : t, usage: { inputTokens: 0, outputTokens: 0 }, fellBack: true };
  }
}

async function readSiteWithProgress(deps: TurnDeps, ctx: Ctx, url: string, emit: Emit): Promise<BriefFromSiteResult> {
  const done: string[] = [];
  await emit.data("data-site-progress", { steps: Object.values(SITE_STEP_LABELS).map((label) => ({ label, state: "pending" })) }, { transient: true });
  const mark = async (stepId: string) => {
    const label = SITE_STEP_LABELS[stepId];
    if (!label || done.includes(label)) return;
    done.push(label);
    await emit.data("data-site-progress", { steps: Object.values(SITE_STEP_LABELS).map((l) => ({ label: l, state: done.includes(l) ? "done" : "pending" })) }, { transient: true });
  };
  const pending: Promise<void>[] = [];
  const result = await deps.readSite(ctx.projectId, url, (id) => { pending.push(mark(id)); });
  await Promise.all(pending);
  for (const s of result.metrics.steps) await mark(s.name);
  return result;
}

function siteFailureReply(reason?: string): string {
  switch (reason) {
    case "js_shell": case "empty_page": return "I could not read much from that page. Describe what you are building in a sentence and I will take it from there.";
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
    const inf = await deps.infer({ context: inferContext(brief, history) });
    usage = addUsage(usage, inf.usage);
    if (inf.kind === "ok") {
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
  const chips = record.status === "finalized" || !lp ? [] : chipsFor((lp.action === "ask" && lp.field ? { action: "ask", field: lp.field } : { action: lp.action === "ask" ? "offerContinue" : lp.action }) as never, brief);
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
