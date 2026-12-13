import { createBriefService, memoryBriefStore } from "../../src/brief/service";
import { emptyBrief, missing, type Brief } from "../../src/brief/schema";
import type { BriefFromSiteResult } from "../../src/brief/workflow";
import type { RespondHandle } from "../../src/onboarding/agents";
import { memoryOnboardingStore } from "../../src/onboarding/store";
import { memoryProjectStore, type ProjectStore } from "../../src/projects/store";
import { memoryTranscript } from "../../src/onboarding/transcript";
import type { Ctx, Emit, TurnDeps } from "../../src/onboarding/turn";
import type { Understood } from "../../src/onboarding/schema";

export const CTX: Ctx = { userId: "dev-user", projectId: "dev-project" };

export const siteBrief = (projectId = CTX.projectId): Brief => {
  const b = emptyBrief({ projectId, sourceUrl: "https://habito.app/", createdBy: "site" });
  b.product = { status: "observed", value: "Habito", quote: "Habito helps busy parents build small daily habits" };
  b.oneLiner = { status: "observed", value: "A habit tracker for busy parents", quote: "Habito helps busy parents build small daily habits" };
  b.audience = { status: "observed", value: "busy parents", quote: "Habito helps busy parents build small daily habits" };
  b.targetCommunities = { status: "inferred", value: ["r/parenting"], confidence: 0.5 };
  return b;
};

export type Fakes = ReturnType<typeof makeDeps>;

/** Fake models: `script` maps a founder message to what `understand` returns; everything else is deterministic. */
/** `understandCause` sets the error cause when `understandFails` (default "boom", a dead model). `respondErrorChunk`: the reply stream carries only an error part and the text is empty, as Agent.stream does when every model in the chain fails. */
export function makeDeps(opts: { script?: Record<string, Understood>; siteOk?: boolean; understandFails?: boolean; understandCause?: string; respondFails?: boolean; respondErrorChunk?: boolean; guardPolicy?: "conditional" | "always"; projects?: ProjectStore } = {}) {
  const briefs = createBriefService(memoryBriefStore());
  const calls = { plain: 0, guarded: 0, respond: 0, infer: 0, site: 0 };
  const understandWith = (kind: "plain" | "guarded") => async (i: { message: string }) => {
    calls[kind]++;
    if (opts.understandFails) return { kind: "error" as const, cause: opts.understandCause ?? "boom", usage: { inputTokens: 0, outputTokens: 0 } };
    return { kind: "ok" as const, value: opts.script?.[i.message] ?? { intent: "answer" as const }, usage: { inputTokens: 40, outputTokens: 10 } };
  };
  const deps: TurnDeps = {
    briefs,
    store: memoryOnboardingStore(),
    transcript: memoryTranscript(),
    readSite: async (projectId, url, onStep) => {
      calls.site++;
      onStep?.("fetchAndClean");
      if (opts.siteOk === false) return { status: "needs_description", reason: "js_shell", metrics: { steps: [], cached: false, jsShell: true, invented: [], inputTokens: 0, outputTokens: 0 } } as BriefFromSiteResult;
      const saved = await briefs.appendVersion({ ...siteBrief(projectId), sourceUrl: url });
      return { status: "brief", brief: saved, metrics: { steps: [{ name: "fetchAndClean", ms: 1 }, { name: "extract", ms: 1 }], cached: false, jsShell: false, invented: [], inputTokens: 100, outputTokens: 20 } } as BriefFromSiteResult;
    },
    understand: { plain: understandWith("plain"), guarded: understandWith("guarded") },
    respond: async (i): Promise<RespondHandle> => {
      calls.respond++;
      if (opts.respondFails) throw new Error("model down");
      if (opts.respondErrorChunk) {
        const error = Object.assign(new Error("No endpoints found"), { statusCode: 404 });
        return { textStream: (async function* () {})(), fullStream: new ReadableStream({ start(c) { c.enqueue({ type: "error", runId: "r", from: "AGENT", payload: { error } }); c.close(); } }), text: Promise.resolve(""), usage: Promise.resolve({ inputTokens: 0, outputTokens: 0 }) };
      }
      const text = `Guide says (${i.context.match(/Ask exactly this[^"]*"([^"]*)"/)?.[1] ?? i.context.slice(0, 30)})`;
      return { textStream: (async function* () { yield text.slice(0, 5); yield text.slice(5); })(), fullStream: new ReadableStream({ start(c) { // the part shapes Agent.stream sends: the deltas sit between text-start and text-end
        c.enqueue({ type: "text-start", runId: "r", from: "AGENT", payload: { id: "t" } });
        for (const part of [text.slice(0, 5), text.slice(5)]) c.enqueue({ type: "text-delta", runId: "r", from: "AGENT", payload: { id: "t", text: part } });
        c.enqueue({ type: "text-end", runId: "r", from: "AGENT", payload: { id: "t" } });
        c.close();
      } }), text: Promise.resolve(text), usage: Promise.resolve({ inputTokens: 60, outputTokens: 15 }) };
    },
    infer: async () => {
      calls.infer++;
      return { kind: "ok", usage: { inputTokens: 80, outputTokens: 30 }, value: { fields: [
        { field: "problem", value: "Keeping habits when life is busy", basis: "from your homepage" },
        { field: "countries", value: ["United States"], basis: "English site" },
        { field: "competitors", value: ["Streaks"], basis: "common alternatives" },
      ] } };
    },
    guardPolicy: opts.guardPolicy ?? "conditional",
    ...(opts.projects ? { projects: opts.projects, clock: () => new Date(Date.UTC(2026, 10, 19, 9)) } : {}),
  };
  return { deps, calls, briefs };
}

export function recordingEmit() {
  const parts: { type: string; data?: unknown; transient?: boolean }[] = [];
  let text = "";
  const emit: Emit = { text: (d) => { text += d; }, data: (type, data, o) => { parts.push({ type, data, transient: o?.transient }); } };
  return { emit, parts, get text() { return text; } };
}
export { missing };

/** C4: a project store with the dev project claimed and no class yet, as for a founder who signed up after 0041. */
export async function classlessProject(projectId = CTX.projectId): Promise<ProjectStore> {
  const s = memoryProjectStore();
  await s.claim(projectId, CTX.userId);
  return s;
}
