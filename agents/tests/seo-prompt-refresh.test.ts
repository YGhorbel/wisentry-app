// PR2: refresh prompt research after a Search Console pull. Fakes and memory stores only: no model, no network.
import { generateKeyPairSync } from "node:crypto";
import { Mastra } from "@mastra/core/mastra";
import { InMemoryStore } from "@mastra/core/storage";
import { describe, expect, it, vi } from "vitest";
import { memoryLeases } from "../src/lease";
import type { GscTransport } from "../src/seo/gsc/auth";
import { GSC_LEASE, runGscPull, type GscRunResult } from "../src/seo/gsc/run";
import { memGscStore } from "../src/seo/gsc/store";
import { memMatchStore } from "../src/seo/match-store";
import { MIN_CANDIDATE_IMPRESSIONS } from "../src/seo/prompt-candidates";
import { promptCandidatesAuto, refreshPromptResearch, withRefresh, type RefreshCounts } from "../src/seo/prompt-refresh";
import { rankPrompts } from "../src/seo/prompt-research";
import { createGscPullWorkflow } from "../src/seo/workflow";
import { promptHash } from "../src/visibility/seed";
import { memoryVisStore } from "../src/visibility/store-memory";
import { newEntityId, newPromptId } from "../src/visibility/types";

const P = "p-refresh";
const now = new Date("2026-11-17T12:00:00Z");
const MATCH_Q = "best crm for small founders";
const NEW_Q = "invoice tool for freelancers";
const PROMPT_TEXT = "which crm is best for small founders";
const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const config = { configured: true as const, key: { clientEmail: "svc@p.iam.gserviceaccount.com", privateKey: pem, tokenUri: "https://oauth2.googleapis.com/token" } };

const transport: GscTransport = async (r) => {
  const ok = (v: unknown) => ({ status: 200, body: JSON.stringify(v) });
  if (r.url.includes("oauth2")) return ok({ access_token: "tok" });
  if (r.url.endsWith("/searchAnalytics/query")) return ok({ rows: [
    { keys: [MATCH_Q], clicks: 4, impressions: 120, ctr: 0.03, position: 5 },
    { keys: [NEW_Q], clicks: 2, impressions: MIN_CANDIDATE_IMPRESSIONS + 80, ctr: 0.02, position: 7 },
  ] });
  if (r.url.endsWith("/sitemaps")) return ok({ sitemap: [] });
  return { status: 404, body: "{}" };
};

async function world(candidatesAuto = false) {
  const gsc = memGscStore(), vis = memoryVisStore(), matches = memMatchStore(), leases = memoryLeases();
  await vis.saveEntity({ id: newEntityId(), projectId: P, kind: "brand", name: "Acme", domains: ["acme.io"], aliases: [], entityKey: "acme.io", source: "user", enabled: true });
  await vis.savePrompt({ id: newPromptId(), projectId: P, text: PROMPT_TEXT, textHash: promptHash(PROMPT_TEXT), tags: [], systemTags: [], source: "user", enabled: true });
  const pullDeps = { config, transport, store: gsc, leases, clock: () => now };
  return { gsc, vis, matches, leases, pullDeps, deps: { gsc, vis, matches, candidatesAuto } };
}
type World = Awaited<ReturnType<typeof world>>;
const pullIt = (w: World) => runGscPull(w.pullDeps, { projectId: P, siteUrl: "sc-domain:acme.io" });
const leakFree = (v: unknown) => { const s = JSON.stringify(v); for (const x of [MATCH_Q, NEW_Q, PROMPT_TEXT]) expect(s).not.toContain(x); };

describe("promptCandidatesAuto", () => {
  it("is on only for 1 or true", () => {
    expect(promptCandidatesAuto({})).toBe(false);
    expect(promptCandidatesAuto({ PROMPT_CANDIDATES_AUTO: "0" })).toBe(false);
    expect(promptCandidatesAuto({ PROMPT_CANDIDATES_AUTO: "yes" })).toBe(false);
    expect(promptCandidatesAuto({ PROMPT_CANDIDATES_AUTO: "1" })).toBe(true);
    expect(promptCandidatesAuto({ PROMPT_CANDIDATES_AUTO: " TRUE " })).toBe(true);
  });
});

describe("refreshPromptResearch", () => {
  it("returns no_pull when nothing was pulled", async () => {
    const w = await world(true);
    expect(await refreshPromptResearch(w.deps, { projectId: P })).toEqual({ match: "no_pull", candidates: "no_pull" });
  });

  it("matches the pull so rankPrompts shows the query's impressions", async () => {
    const w = await world();
    await pullIt(w);
    const r = await refreshPromptResearch(w.deps, { projectId: P });
    expect(r).toMatchObject({ match: "ok", matched: 1, unmatched: 1, candidates: "off" });
    leakFree(r);
    const ranked = await rankPrompts({ projectId: P, gsc: w.gsc, vis: w.vis, matches: w.matches });
    expect(ranked.ranked[0]).toMatchObject({ signal: "search_console", impressions: 120 });
  });

  it("flag off: candidates off and no prompt is saved", async () => {
    const w = await world(false);
    await pullIt(w);
    const save = vi.spyOn(w.vis, "savePrompt");
    expect((await refreshPromptResearch(w.deps, { projectId: P })).candidates).toBe("off");
    expect(save).not.toHaveBeenCalled();
  });

  it("flag on: saves candidates disabled from search_console, a second refresh creates none", async () => {
    const w = await world(true);
    await pullIt(w);
    const r1 = await refreshPromptResearch(w.deps, { projectId: P });
    expect(r1).toMatchObject({ match: "ok", candidates: "ok", created: 1 });
    leakFree(r1);
    const saved = (await w.vis.listPrompts(P)).find((p) => p.text === NEW_Q);
    expect(saved).toMatchObject({ enabled: false, source: "search_console" });
    const r2 = await refreshPromptResearch(w.deps, { projectId: P });
    expect(r2).toMatchObject({ match: "ok", candidates: "ok", created: 0 });
    expect(await w.vis.listPrompts(P)).toHaveLength(2);
  });

  it("runs the match before the candidates", async () => {
    const w = await world(true);
    await pullIt(w);
    const order: string[] = [];
    const replace = w.matches.replace.bind(w.matches);
    w.matches.replace = async (...a) => { order.push("match"); return replace(...a); };
    const save = w.vis.savePrompt.bind(w.vis);
    w.vis.savePrompt = async (p) => { order.push("candidate"); return save(p); };
    await refreshPromptResearch(w.deps, { projectId: P });
    expect(order).toEqual(["match", "candidate"]);
  });

  it("a match error reports error and skips the candidates, with no message", async () => {
    const w = await world(true);
    await pullIt(w);
    w.matches.replace = async () => { throw new Error(`boom ${NEW_Q}`); };
    const save = vi.spyOn(w.vis, "savePrompt");
    const r = await refreshPromptResearch(w.deps, { projectId: P });
    expect(r.match).toBe("error");
    expect(r.candidates).not.toBe("ok");
    expect(save).not.toHaveBeenCalled();
    expect(JSON.stringify(r)).not.toContain("boom");
  });

  it("a candidates error reports error and never throws", async () => {
    const w = await world(true);
    await pullIt(w);
    w.vis.savePrompt = async () => { throw new Error("db down"); };
    const r = await refreshPromptResearch(w.deps, { projectId: P });
    expect(r).toMatchObject({ match: "ok", candidates: "error" });
    expect(JSON.stringify(r)).not.toContain("db down");
  });

  it("a bad days value reports error instead of throwing", async () => {
    const w = await world();
    expect((await refreshPromptResearch(w.deps, { projectId: P, days: 9999 })).match).toBe("error");
  });
});

describe("withRefresh", () => {
  const okPull: GscRunResult = { status: "ok", id: "g1", queries: 2, pages: 0, sitemaps: 0, inspections: 0, inspectionErrors: 0 };
  const counts: RefreshCounts = { match: "ok", matched: 1, unmatched: 1, candidates: "off" };
  it("adds counts to an ok pull only, with the pull's days", async () => {
    const refresh = vi.fn(async () => counts);
    expect(await withRefresh(async () => okPull, refresh)({ projectId: P, siteUrl: "s", days: 90 })).toEqual({ ...okPull, refresh: counts });
    expect(refresh).toHaveBeenCalledWith({ projectId: P, days: 90 });
  });
  it.each<GscRunResult>([
    { status: "skipped", reason: "already pulled today" }, { status: "error", message: "x" }, { status: "not_configured", reason: "r" }, { status: "busy" }, { status: "property_not_accessible" },
  ])("calls no refresh for %j", async (res) => {
    const refresh = vi.fn(async () => counts);
    expect(await withRefresh(async () => res, refresh)({ projectId: P, siteUrl: "s" })).toEqual(res);
    expect(refresh).not.toHaveBeenCalled();
  });
  it("a refresh that throws leaves the pull ok and adds nothing", async () => {
    const out = await withRefresh(async () => okPull, async () => { throw new Error("x"); })({ projectId: P, siteUrl: "s" });
    expect(out).toEqual(okPull);
  });
});

describe("gscPullRun with a refresh", () => {
  const run = async (w: World, refresh?: Parameters<typeof createGscPullWorkflow>[1]) => {
    const wf = createGscPullWorkflow({ ...w.pullDeps, projectProperty: async () => "sc-domain:acme.io" }, refresh);
    const m = new Mastra({ workflows: { gscPullRun: wf }, storage: new InMemoryStore() });
    const r = await (await m.getWorkflow("gscPullRun").createRun()).start({ inputData: { projectId: P } });
    expect(r.status).toBe("success");
    return (r as unknown as { result: Record<string, unknown> }).result;
  };
  const real = (w: World) => (i: { projectId: string; days?: number }) => refreshPromptResearch(w.deps, i);

  it("an ok pull is followed by counts and matched rows", async () => {
    const w = await world(true);
    const out = await run(w, real(w));
    expect(out).toMatchObject({ status: "ok", queries: 2, refresh: { match: "ok", matched: 1, candidates: "ok", created: 1 } });
    leakFree(out);
  });
  it("without a refresh the output is as before", async () => {
    const out = await run(await world());
    expect(out.refresh).toBeUndefined();
    expect(out.status).toBe("ok");
  });
  it("a pull that is not ok calls no refresh (skipped, busy)", async () => {
    const w = await world();
    const spy = vi.fn(async () => ({ match: "ok" as const, candidates: "off" as const }));
    await run(w);
    expect((await run(w, spy)).status).toBe("skipped");
    const held = await world();
    await held.leases.acquire(P, GSC_LEASE, "other", 60_000, now);
    expect((await run(held, spy)).status).toBe("busy");
    expect(spy).not.toHaveBeenCalled();
  });
  it("a refresh that throws leaves the pull counts in the output", async () => {
    const out = await run(await world(), async () => { throw new Error("nope"); });
    expect(out).toMatchObject({ status: "ok", queries: 2 });
    expect(out.refresh).toBeUndefined();
  });
});
