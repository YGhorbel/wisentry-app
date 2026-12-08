import { describe, expect, it, vi } from "vitest";
import { buildTargets } from "../src/visibility/targets";

/**
 * H34c: the Perplexity target calls the Agent API (POST https://api.perplexity.ai/v1/agent), which replaced Sonar Chat Completions
 * (support ended 2026-09-27). The fake reply follows the documented response shape, read on 2026-11-19 at
 * https://docs.perplexity.ai/api-reference/agent-post.md and https://docs.perplexity.ai/docs/agent-api/quickstart.md.
 */
const KEYS = { PERPLEXITY_API_KEY: "pplx-SECRET", VIS_MODEL_PERPLEXITY: "fast" };
const res = (status: number, body: unknown): Response => { const r = { ok: status >= 200 && status < 300, status, json: async () => body, clone: () => r } as unknown as Response; return r; };
const ctx = { brand: "Lumen", competitors: ["Halo"] };
const P = { text: "best vitamin c serum for sensitive skin" };
const target = (env: Record<string, string>, fetchFn: typeof fetch) => buildTargets(env, fetchFn).find((t) => t.id === "perplexity")!;
const call = async (env: Record<string, string>, body: unknown) => {
  const fetchFn = vi.fn(async (_u: string, _i: RequestInit) => res(200, body));
  const out = await target(env, fetchFn as never).ask(P, ctx, {});
  const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
  return { out, url, init, sent: JSON.parse(String(init.body)) as Record<string, unknown> };
};

const searchItem = {
  type: "search_results",
  queries: ["best vitamin c serum sensitive skin", "lumen serum review"],
  results: [
    { id: 1, url: "https://byrdie.com/a?utm_source=pplx", title: "Byrdie", snippet: "s", date: "2026-10-01", source: "web" },
    { id: 2, url: "https://reddit.com/r/b", title: "Reddit thread", snippet: "s", source: "web" },
    { id: 3, url: "https://allure.com/c", title: "Allure", snippet: "s", source: "web" },
  ],
};
const message = (text: string, annotations: unknown[] = []) => ({ type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations }] });
const reply = (output: unknown[]) => ({
  id: "resp_1", object: "response", created_at: 1771891464, status: "completed", model: "openai/gpt-6-luna", effort: "fast", error: null, output,
  usage: { input_tokens: 40, output_tokens: 25, total_tokens: 65, cost: { currency: "USD", input_cost: 0.00001, output_cost: 0.00002, total_cost: 0.00253 }, tool_calls_details: { search_web: { invocation: 1 } } },
});

describe("Perplexity target (Agent API)", () => {
  it("posts to /v1/agent with the key in the header and an effort, input and max_output_tokens body", async () => {
    const { url, init, sent } = await call(KEYS, reply([searchItem, message("Lumen leads [1].")]));
    expect(url).toBe("https://api.perplexity.ai/v1/agent");
    expect(init.headers).toMatchObject({ authorization: "Bearer pplx-SECRET" });
    expect(url).not.toContain("SECRET");
    expect(sent).toEqual({ effort: "fast", input: P.text, max_output_tokens: 1200 });
  });

  it("reads the answer from message items, citations from [n] markers and the rest of the results as sources", async () => {
    const { out } = await call(KEYS, reply([searchItem, message("Lumen leads for sensitive skin [2][1]."), message(" Halo is cheaper.")]));
    expect(out.text).toBe("Lumen leads for sensitive skin [2][1]. Halo is cheaper.");
    expect(out.citations).toEqual([
      { url: "https://reddit.com/r/b", title: "Reddit thread", domain: "reddit.com", index: 0 },
      { url: "https://byrdie.com/a", title: "Byrdie", domain: "byrdie.com", index: 1 },
    ]);
    expect(out.sources).toEqual([{ url: "https://allure.com/c", title: "Allure" }]);
    expect(out.searchQueries).toEqual(["best vitamin c serum sensitive skin", "lumen serum review"]);
    expect(out.modelVersion).toBe("openai/gpt-6-luna");
    expect(out).toMatchObject({ inputTokens: 40, outputTokens: 25 });
  });

  it("maps source-typed [web:n] markers to the result with id n", async () => {
    const { out } = await call({ ...KEYS, VIS_MODEL_PERPLEXITY: "low" }, reply([searchItem, message("Gentle [web:3].")]));
    expect(out.citations.map((c) => c.url)).toEqual(["https://allure.com/c"]);
  });

  it("counts url_citation annotations as citations, ahead of markers", async () => {
    const ann = [{ type: "url_citation", url: "https://allure.com/c", title: "Allure", start_index: 0, end_index: 6 }];
    const { out } = await call(KEYS, reply([searchItem, message("Lumen [1].", ann)]));
    expect(out.citations.map((c) => c.url)).toEqual(["https://allure.com/c", "https://byrdie.com/a"]);
  });

  it("ignores markers with no matching result", async () => {
    const { out } = await call(KEYS, reply([searchItem, message("Lumen [9].")]));
    expect(out.citations).toEqual([]);
    expect(out.sources.map((s) => s.url)).toEqual(["https://byrdie.com/a", "https://reddit.com/r/b", "https://allure.com/c"]);
  });

  it("maps a legacy Sonar model name to the documented effort level", async () => {
    for (const [legacy, effort] of [["sonar", "fast"], ["sonar-pro", "fast"], ["sonar-reasoning-pro", "low"], ["sonar-deep-research", "high"]] as const) {
      const { sent } = await call({ ...KEYS, VIS_MODEL_PERPLEXITY: legacy }, reply([]));
      expect(sent).toEqual({ effort, input: P.text, max_output_tokens: 1200 });
    }
  });

  it("passes a pinned effort version through unchanged", async () => {
    const { sent } = await call({ ...KEYS, VIS_MODEL_PERPLEXITY: "fast@2026-09-29.0" }, reply([]));
    expect(sent.effort).toBe("fast@2026-09-29.0");
  });

  it("sends a provider/model id as model, with the web_search tool the docs require for direct model calls", async () => {
    const { sent } = await call({ ...KEYS, VIS_MODEL_PERPLEXITY: "openai/gpt-6-luna" }, reply([]));
    expect(sent).toEqual({ model: "openai/gpt-6-luna", input: P.text, max_output_tokens: 1200, tools: [{ type: "web_search" }] });
  });

  it("treats a reply with no output as an empty answer and falls back to the configured name", async () => {
    const { out } = await call(KEYS, { id: "resp_2", object: "response", status: "completed", output: [] });
    expect(out).toMatchObject({ text: "", citations: [], sources: [], searchQueries: [], modelVersion: "fast", inputTokens: 0, outputTokens: 0 });
  });

  it("charges the typical price per answer, as the other engines do, not usage.cost", async () => {
    const { out } = await call(KEYS, reply([message("x")]));
    expect(out.costUsd).toBe(0.01);
  });
});
