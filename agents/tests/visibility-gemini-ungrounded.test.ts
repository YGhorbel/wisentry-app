import { describe, expect, it, vi } from "vitest";
import { TargetError, buildTargets, runnableTargets } from "../src/visibility/targets";
import { findEngine, isSelectableEngine } from "../src/visibility/engines";
import { buildRegistry } from "../src/registry";

/** gemini-ungrounded (brief 2026-11-19): a Gemini free-tier test engine with no Google Search grounding. Fake fetch only. */
const DEV = { DEPLOY_ENV: "development", FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true", GOOGLE_GENERATIVE_AI_API_KEY: "g-SECRET", VIS_MODEL_GEMINI_UNGROUNDED: "gemini-3.8-flash", VIS_MODEL_GEMINI: "m-gemini" };
const res = (status: number, body: unknown): Response => { const r = { ok: status >= 200 && status < 300, status, json: async () => body, clone: () => r } as unknown as Response; return r; };
const find = (env: Record<string, string>, id: string, fetchFn: typeof fetch = vi.fn() as never) => buildTargets(env, fetchFn).find((t) => t.id === id)!;
const ctx = { brand: "Lumen", competitors: ["Halo"] };
const P = { text: "best vitamin c serum for sensitive skin" };
const reply = {
  modelVersion: "m-flash-2026",
  candidates: [{ content: { parts: [{ text: "Lumen " }, { text: "is gentle." }] }, groundingMetadata: { webSearchQueries: ["should be ignored"], groundingChunks: [{ web: { uri: "https://example.com/x", title: "example.com" } }] } }],
  usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 20 },
};

describe("gemini-ungrounded target", () => {
  it("is an internal_test_only API target on its own engine, free, and the grounded gemini target stays blocked", () => {
    const t = find(DEV, "gemini-ungrounded");
    expect(t).toMatchObject({ engineId: "gemini-ungrounded", surface: "api", terms: "internal_test_only", price: { typicalUsd: 0, worstUsd: 0 } });
    expect(find(DEV, "gemini")).toMatchObject({ engineId: "gemini", terms: "blocked" });
    expect(findEngine("gemini-ungrounded")).toEqual({ id: "gemini-ungrounded", label: "Gemini (test engine, no web search)", terms: "internal_test_only", webSearch: false });
    expect(findEngine("gemini")?.terms).toBe("blocked");
    expect(isSelectableEngine("gemini-ungrounded")).toBe(true);
  });

  it("sends no tools (no Google Search grounding), keeps the key in a header and returns no citations, sources or queries", async () => {
    const fetchFn = vi.fn(async (_u: string, _i: RequestInit) => res(200, reply));
    const out = await find(DEV, "gemini-ungrounded", fetchFn as never).ask(P, ctx, {});
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent");
    expect(url).not.toContain("g-SECRET");
    expect(init.headers).toMatchObject({ "x-goog-api-key": "g-SECRET" });
    const body = JSON.parse(String(init.body));
    expect(body).not.toHaveProperty("tools");
    expect(body.contents).toEqual([{ role: "user", parts: [{ text: P.text }] }]);
    expect(out).toMatchObject({ text: "Lumen is gentle.", citations: [], sources: [], searchQueries: [], modelVersion: "m-flash-2026", inputTokens: 40, outputTokens: 20, costUsd: 0 });
  });

  it("is configured only with DEPLOY_ENV=development, the training opt-in, a key and a model", () => {
    expect(find(DEV, "gemini-ungrounded").configured).toBe(true);
    const without = (k: keyof typeof DEV) => { const e: Record<string, string> = { ...DEV }; delete e[k]; return e; };
    for (const k of ["DEPLOY_ENV", "FREE_MODE_ALLOW_TRAINING_PROVIDERS", "GOOGLE_GENERATIVE_AI_API_KEY", "VIS_MODEL_GEMINI_UNGROUNDED"] as const) {
      expect(find(without(k), "gemini-ungrounded").configured, k).toBe(false);
    }
    for (const DEPLOY_ENV of ["production", "staging", ""]) expect(find({ ...DEV, DEPLOY_ENV }, "gemini-ungrounded").configured, DEPLOY_ENV).toBe(false);
    expect(find({ ...DEV, FREE_MODE_ALLOW_TRAINING_PROVIDERS: "1" }, "gemini-ungrounded").configured).toBe(false);
  });

  it("runs in internal tests only, never in customer runs, and dev runs get the stub", () => {
    const ts = buildTargets(DEV, vi.fn() as never);
    expect(runnableTargets(ts, ["gemini-ungrounded"], DEV, "internal_test").targets.map((t) => t.id)).toEqual(["gemini-ungrounded"]);
    expect(runnableTargets(ts, ["gemini-ungrounded"], { ...DEV, VIS_ALLOW_NEEDS_REVIEW: "1" }, "customer")).toEqual({ targets: [], skipped: { target_terms_blocked: 1 } });
    const dev = runnableTargets(ts, ["gemini-ungrounded"], DEV, "dev").targets;
    expect(dev.map((t) => t.id)).not.toContain("gemini-ungrounded");
    const off = runnableTargets(buildTargets({ ...DEV, DEPLOY_ENV: "production" }, vi.fn() as never), ["gemini-ungrounded"], {}, "internal_test");
    expect(off).toEqual({ targets: [], skipped: { target_not_configured: 1 } });
  });

  it("is never the grounded gemini target, whatever the run type", () => {
    const ts = buildTargets(DEV, vi.fn() as never);
    for (const runType of ["internal_test", "customer"] as const) {
      expect(runnableTargets(ts, ["gemini", "gemini-ungrounded"], { ...DEV, VIS_ALLOW_NEEDS_REVIEW: "1" }, runType).targets.map((t) => t.id)).not.toContain("gemini");
    }
  });

  it("has a registry entry with the test-engine label, no paid_call risk and no citations promised", () => {
    const e = buildRegistry({ readFile: () => { throw new Error("no file"); } }).find((x) => x.id === "gemini-ungrounded")!;
    expect(e).toMatchObject({ kind: "answer_engine", name: "Gemini (test engine, no web search)", terms: "internal_test_only", hosts: ["generativelanguage.googleapis.com"], runTypes: ["internal_test"] });
    expect(e.risk).not.toContain("paid_call");
    expect(e.description).not.toMatch(/citation/i);
    expect(e.envNames).toEqual(expect.arrayContaining(["GOOGLE_GENERATIVE_AI_API_KEY", "VIS_MODEL_GEMINI_UNGROUNDED", "FREE_MODE_ALLOW_TRAINING_PROVIDERS"]));
    expect(e.enabled(DEV)).toBe(true);
    expect(e.enabled({ ...DEV, DEPLOY_ENV: "production" })).toBe(false);
  });

  it("refuses any model that is not on the free Gemini allowlist, and logs the reason by name only", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      for (const m of ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemma-4-31b-it"]) expect(find({ ...DEV, VIS_MODEL_GEMINI_UNGROUNDED: m }, "gemini-ungrounded").configured, m).toBe(true);
      expect(warn).not.toHaveBeenCalled();
      for (const m of ["gemini-2.5-pro", "gemini-3.8-pro", "google/gemini-3.8-flash", "openai/gpt-oss-20b", "m-flash"]) {
        warn.mockClear();
        expect(find({ ...DEV, VIS_MODEL_GEMINI_UNGROUNDED: m }, "gemini-ungrounded").configured, m).toBe(false);
        expect(warn).toHaveBeenCalledTimes(1);
        const line = String(warn.mock.calls[0][0]);
        expect(JSON.parse(line)).toEqual({ event: "vis_engine_not_configured", target: "gemini-ungrounded", reason: "model_not_free", setting: "VIS_MODEL_GEMINI_UNGROUNDED" });
        expect(line).not.toContain(m);
        expect(line).not.toContain("g-SECRET");
      }
    } finally { warn.mockRestore(); }
  });

  it("re-checks the whole gate inside ask() and refuses, without a call, when any part fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const breaks: Record<string, (e: Record<string, string | undefined>) => void> = {
        deploy_env: (e) => { e.DEPLOY_ENV = "production"; },
        training_opt_in: (e) => { delete e.FREE_MODE_ALLOW_TRAINING_PROVIDERS; },
        key: (e) => { e.GOOGLE_GENERATIVE_AI_API_KEY = " "; },
        model: (e) => { delete e.VIS_MODEL_GEMINI_UNGROUNDED; },
        model_not_free: (e) => { e.VIS_MODEL_GEMINI_UNGROUNDED = "gemini-3.8-pro"; },
      };
      for (const [reason, breakIt] of Object.entries(breaks)) {
        const env: Record<string, string | undefined> = { ...DEV };
        const fetchFn = vi.fn(async () => res(200, reply));
        const t = buildTargets(env, fetchFn as never).find((x) => x.id === "gemini-ungrounded")!;
        expect(t.configured, reason).toBe(true);
        breakIt(env);
        warn.mockClear();
        const err = await t.ask(P, ctx, {}).catch((e: unknown) => e);
        expect(err, reason).toBeInstanceOf(TargetError);
        expect((err as TargetError).kind).toBe("engine_error");
        expect(fetchFn, reason).not.toHaveBeenCalled();
        const line = String(warn.mock.calls.at(-1)?.[0]);
        expect(JSON.parse(line), reason).toEqual({ event: "vis_engine_not_configured", target: "gemini-ungrounded", reason });
        expect(line).not.toContain("g-SECRET");
      }
    } finally { warn.mockRestore(); }
  });

  it("asks with the model and key the gate just checked, not the ones read at boot", async () => {
    const env: Record<string, string | undefined> = { ...DEV };
    const fetchFn = vi.fn(async (_u: string, _i: RequestInit) => res(200, reply));
    const t = buildTargets(env, fetchFn as never).find((x) => x.id === "gemini-ungrounded")!;
    env.VIS_MODEL_GEMINI_UNGROUNDED = "gemini-3.5-flash-lite";
    env.GOOGLE_GENERATIVE_AI_API_KEY = "g-OTHER";
    await t.ask(P, ctx, {});
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent");
    expect(init.headers).toMatchObject({ "x-goog-api-key": "g-OTHER" });
  });
});
