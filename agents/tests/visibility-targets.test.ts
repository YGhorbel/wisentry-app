import { describe, expect, it, vi } from "vitest";
import { buildTargets, runnableTargets, TargetError, type AnswerTarget } from "../src/visibility/targets";
import { stubTarget } from "../src/visibility/target-stub";

const KEYS = { OPENAI_API_KEY: "sk-openai-SECRET", ANTHROPIC_API_KEY: "sk-anthropic-SECRET", GOOGLE_GENERATIVE_AI_API_KEY: "g-SECRET", PERPLEXITY_API_KEY: "pplx-SECRET", VIS_MODEL_OPENAI: "m-openai", VIS_MODEL_ANTHROPIC: "m-anthropic", VIS_MODEL_GEMINI: "m-gemini", VIS_MODEL_PERPLEXITY: "m-pplx" };
const res = (status: number, body: unknown): Response => { const r = { ok: status >= 200 && status < 300, status, json: async () => body, clone: () => r } as unknown as Response; return r; };
const ctx = { brand: "Lumen", competitors: ["Halo"] };
const P = { text: "best vitamin c serum for sensitive skin" };
const find = (env: Record<string, string>, id: string, fetchFn: typeof fetch) => buildTargets(env, fetchFn).find((t) => t.id === id)!;

describe("manifest", () => {
  it("lists the stub, four API targets and two blocked scrape targets, with terms and prices", () => {
    const ts = buildTargets({}, vi.fn() as never);
    expect(ts.map((t) => t.id)).toEqual(["stub", "openai", "anthropic", "gemini", "perplexity", "ai-overview-scrape", "chatgpt-ui-scrape"]);
    expect(ts.find((t) => t.id === "stub")).toMatchObject({ terms: "ok", price: { typicalUsd: 0, worstUsd: 0 } });
    for (const id of ["openai", "anthropic", "perplexity"]) expect(ts.find((t) => t.id === id)).toMatchObject({ terms: "internal_test_only", surface: "api" });
    expect(ts.find((t) => t.id === "gemini")).toMatchObject({ terms: "blocked", surface: "api" }); // H34a: grounding terms forbid caching
    for (const id of ["ai-overview-scrape", "chatgpt-ui-scrape"]) expect(ts.find((t) => t.id === id)?.terms).toBe("blocked");
    expect(ts.find((t) => t.id === "chatgpt-ui-scrape")?.surface).toBe("scraped");
  });
  it("lets an env var set a price", () => {
    const t = buildTargets({ VIS_PRICE_OPENAI_USD: "0.04", VIS_WORST_OPENAI_USD: "0.09" }, vi.fn() as never).find((x) => x.id === "openai")!;
    expect(t.price).toEqual({ typicalUsd: 0.04, worstUsd: 0.09 });
  });
});

describe("runnableTargets", () => {
  const ts = (env: Record<string, string>) => buildTargets(env, vi.fn() as never);
  it("dev runs use the stub for every engine and never an API", () => {
    const r = runnableTargets(ts(KEYS), ["chatgpt", "claude"], {}, "dev");
    expect(r.targets.map((t) => `${t.id}:${t.engineId}`)).toEqual(["stub:chatgpt", "stub:claude"]);
  });
  it("the stub is refused in production", () => {
    const r = runnableTargets(ts({}), ["chatgpt"], { DEPLOY_ENV: "production" }, "dev");
    expect(r.targets).toEqual([]);
    expect(r.skipped.target_terms_blocked).toBe(1);
  });
  it("customer runs refuse internal_test_only and blocked targets, even with the allow flag", () => {
    const r = runnableTargets(ts(KEYS), ["chatgpt", "claude", "perplexity", "gemini", "google-ai-overview"], { VIS_ALLOW_NEEDS_REVIEW: "1" }, "customer");
    expect(r.targets).toEqual([]);
    expect(r.skipped.target_terms_blocked).toBe(5);
  });
  it("internal tests run internal_test_only targets without the allow flag, given keys and a model id", () => {
    const ok = runnableTargets(ts(KEYS), ["chatgpt", "claude", "perplexity"], {}, "internal_test");
    expect(ok.targets.map((t) => t.id)).toEqual(["openai", "anthropic", "perplexity"]);
    const noKey = runnableTargets(ts({ ...KEYS, OPENAI_API_KEY: "" }), ["chatgpt"], {}, "internal_test");
    expect(noKey.targets).toEqual([]);
    expect(noKey.skipped.target_not_configured).toBe(1);
    const noModel = runnableTargets(ts({ ...KEYS, VIS_MODEL_PERPLEXITY: "" }), ["perplexity"], {}, "internal_test");
    expect(noModel.skipped.target_not_configured).toBe(1);
  });
  it("Gemini is refused in internal tests even with VIS_ALLOW_NEEDS_REVIEW=1, keys and a model", () => {
    const r = runnableTargets(ts(KEYS), ["gemini"], { VIS_ALLOW_NEEDS_REVIEW: "1" }, "internal_test");
    expect(r.targets).toEqual([]);
    expect(r.skipped).toEqual({ target_terms_blocked: 1 });
  });
  it("never returns the gemini target, for any run type and any flag", () => {
    for (const runType of ["dev", "internal_test", "customer"] as const) {
      for (const env of [{}, { VIS_ALLOW_NEEDS_REVIEW: "1" }]) {
        const r = runnableTargets(ts(KEYS), ["gemini", "chatgpt"], env, runType);
        expect(r.targets.map((t) => t.id), `${runType} ${JSON.stringify(env)}`).not.toContain("gemini");
        if (runType !== "dev") expect(r.targets.map((t) => t.engineId), runType).not.toContain("gemini");
      }
    }
  });
  it("AI Overviews is never runnable", () => {
    expect(runnableTargets(ts(KEYS), ["google-ai-overview"], { VIS_ALLOW_NEEDS_REVIEW: "1" }, "internal_test").targets).toEqual([]);
  });
});

describe("stub target", () => {
  it("is deterministic, mentions the brand in some answers and not others, and reports citations and search queries", async () => {
    const t = stubTarget("chatgpt");
    const prompts = Array.from({ length: 12 }, (_, i) => ({ text: `question number ${i} about serums` }));
    const outs = await Promise.all(prompts.map((p) => t.ask(p, ctx, {})));
    expect(await t.ask(prompts[0], ctx, {})).toEqual(outs[0]);
    const named = outs.filter((o) => o.text.includes("Lumen")).length;
    expect(named).toBeGreaterThan(0);
    expect(named).toBeLessThan(outs.length);
    expect(outs[0].citations.length).toBeGreaterThan(0);
    expect(outs[0].searchQueries.length).toBeGreaterThan(0);
    expect(outs[0].costUsd).toBe(0);
  });
});

describe("OpenAI target", () => {
  const reply = {
    model: "m-openai-2026",
    output: [
      { type: "web_search_call", action: { type: "search", query: "best vitamin c serum sensitive skin" } },
      { type: "message", content: [{ type: "output_text", text: "Lumen is gentle. Halo is stronger.", annotations: [{ type: "url_citation", url: "https://byrdie.com/serum?utm_source=x", title: "Best serums" }, { type: "url_citation", url: "javascript:alert(1)", title: "bad" }] }] },
    ],
    usage: { input_tokens: 900, output_tokens: 120 },
  };
  it("sends the prompt with web search and parses text, citations, queries and usage", async () => {
    const fetchFn = vi.fn(async (_u: string, _i: RequestInit) => res(200, reply));
    const out = await find(KEYS, "openai", fetchFn as never).ask(P, ctx, {});
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect(init.headers).toMatchObject({ authorization: "Bearer sk-openai-SECRET" });
    expect(JSON.parse(String(init.body))).toMatchObject({ model: "m-openai", input: P.text, tools: [{ type: "web_search" }], store: false });
    expect(out.text).toBe("Lumen is gentle. Halo is stronger.");
    expect(out.citations).toEqual([{ url: "https://byrdie.com/serum", title: "Best serums", domain: "byrdie.com", index: 0 }]);
    expect(out.searchQueries).toEqual(["best vitamin c serum sensitive skin"]);
    expect(out).toMatchObject({ modelVersion: "m-openai-2026", inputTokens: 900, outputTokens: 120 });
    expect(out.costUsd).toBeGreaterThan(0);
  });
});

describe("Anthropic target", () => {
  const reply = {
    model: "m-anthropic-2026",
    content: [
      { type: "server_tool_use", name: "web_search", input: { query: "vitamin c serum sensitive skin" } },
      { type: "web_search_tool_result", content: [{ type: "web_search_result", url: "https://allure.com/a", title: "Allure" }, { type: "web_search_result", url: "https://reddit.com/r/x", title: "Thread" }] },
      { type: "text", text: "Lumen is often recommended.", citations: [{ type: "web_search_result_location", url: "https://allure.com/a", title: "Allure" }] },
    ],
    usage: { input_tokens: 700, output_tokens: 90 },
  };
  it("parses cited pages as citations and the rest of the results as sources", async () => {
    const fetchFn = vi.fn(async (_u: string, _i: RequestInit) => res(200, reply));
    const out = await find(KEYS, "anthropic", fetchFn as never).ask(P, ctx, {});
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(init.headers).toMatchObject({ "x-api-key": "sk-anthropic-SECRET", "anthropic-version": "2023-06-01" });
    expect(JSON.parse(String(init.body)).tools).toEqual([{ type: "web_search_20250305", name: "web_search", max_uses: 1 }]);
    expect(out.text).toBe("Lumen is often recommended.");
    expect(out.citations.map((c) => c.domain)).toEqual(["allure.com"]);
    expect(out.sources.map((s) => s.url)).toEqual(["https://reddit.com/r/x"]);
    expect(out.searchQueries).toEqual(["vitamin c serum sensitive skin"]);
  });
});

describe("Gemini target", () => {
  const reply = {
    modelVersion: "m-gemini-2026",
    candidates: [{ content: { parts: [{ text: "Lumen " }, { text: "is gentle." }] }, groundingMetadata: { webSearchQueries: ["lumen serum review"], groundingChunks: [{ web: { uri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc", title: "byrdie.com" } }] } }],
    usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 30 },
  };
  it("uses the google_search tool and reads grounding chunks, taking the domain from the chunk title", async () => {
    const fetchFn = vi.fn(async (_u: string, _i: RequestInit) => res(200, reply));
    const out = await find(KEYS, "gemini", fetchFn as never).ask(P, ctx, {});
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/m-gemini:generateContent");
    expect(init.headers).toMatchObject({ "x-goog-api-key": "g-SECRET" });
    expect(url).not.toContain("g-SECRET");
    expect(JSON.parse(String(init.body)).tools).toEqual([{ google_search: {} }]);
    expect(out.text).toBe("Lumen is gentle.");
    expect(out.citations).toEqual([{ url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc", title: "byrdie.com", domain: "byrdie.com", index: 0 }]);
    expect(out.searchQueries).toEqual(["lumen serum review"]);
  });
});

describe("Perplexity target", () => {
  const reply = { model: "sonar", choices: [{ message: { content: "Lumen leads for sensitive skin [1]." } }], citations: ["https://byrdie.com/a", "https://reddit.com/r/b"], search_results: [{ title: "Byrdie", url: "https://byrdie.com/a" }], usage: { prompt_tokens: 40, completion_tokens: 25 } };
  it("reads the answer and its citation list", async () => {
    const fetchFn = vi.fn(async (_u: string, _i: RequestInit) => res(200, reply));
    const out = await find(KEYS, "perplexity", fetchFn as never).ask(P, ctx, {});
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.perplexity.ai/chat/completions");
    expect(init.headers).toMatchObject({ authorization: "Bearer pplx-SECRET" });
    expect(out.text).toBe("Lumen leads for sensitive skin [1].");
    expect(out.citations.map((c) => c.url)).toEqual(["https://byrdie.com/a", "https://reddit.com/r/b"]);
    expect(out.citations[0].title).toBe("Byrdie");
    expect(out.inputTokens).toBe(40);
  });
});

describe("API errors", () => {
  const ask = (status: number, body: unknown = { error: { message: "secret detail sk-openai-SECRET" } }) => find(KEYS, "openai", (async () => res(status, body)) as never).ask(P, ctx, {});
  it("maps statuses to short kinds and never carries the response body or the key", async () => {
    for (const [status, kind] of [[401, "auth"], [403, "auth"], [429, "rate_limited"], [500, "engine_error"], [400, "engine_error"]] as const) {
      const e = await ask(status).catch((x) => x);
      expect(e).toBeInstanceOf(TargetError);
      expect((e as TargetError).kind).toBe(kind);
      expect(String(e)).not.toContain("SECRET");
      expect(String(e)).not.toContain("secret detail");
    }
  });
  it("logs the host, the status and the provider's error code, never the message or the key", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await ask(404, { error: { code: 404, status: "NOT_FOUND", message: "secret detail sk-openai-SECRET" } }).catch(() => {});
      await ask(500, "not json sk-openai-SECRET").catch(() => {});
      const lines = warn.mock.calls.map((c) => String(c[0]));
      expect(JSON.parse(lines[0])).toEqual({ event: "vis_engine_http", host: "api.openai.com", status: 404, code: "NOT_FOUND" });
      expect(JSON.parse(lines[1])).toEqual({ event: "vis_engine_http", host: "api.openai.com", status: 500 });
      expect(lines.join("")).not.toContain("SECRET");
    } finally { warn.mockRestore(); }
  });
  it("maps a network failure and an abort", async () => {
    const down = find(KEYS, "openai", (async () => { throw new TypeError("fetch failed: sk-openai-SECRET"); }) as never);
    const e1 = await down.ask(P, ctx, {}).catch((x) => x);
    expect((e1 as TargetError).kind).toBe("engine_error");
    expect(String(e1)).not.toContain("SECRET");
    const hang = find(KEYS, "openai", ((_u: string, init: RequestInit) => new Promise((_ok, no) => init.signal?.addEventListener("abort", () => no(new DOMException("a", "AbortError"))))) as never);
    const ac = new AbortController();
    const p = hang.ask(P, ctx, { signal: ac.signal, timeoutMs: 20 }).catch((x) => x);
    expect(((await p) as TargetError).kind).toBe("engine_timeout");
  });
  it("treats a reply without text as an empty answer, not an error", async () => {
    const out = await find(KEYS, "openai", (async () => res(200, { output: [] })) as never).ask(P, ctx, {});
    expect(out.text).toBe("");
  });
  it("a malformed JSON body is an engine error", async () => {
    const bad = find(KEYS, "openai", (async () => ({ ok: true, status: 200, json: async () => { throw new Error("bad json"); } })) as never);
    expect(((await bad.ask(P, ctx, {}).catch((x) => x)) as TargetError).kind).toBe("engine_error");
  });
});

export type _Unused = AnswerTarget;
