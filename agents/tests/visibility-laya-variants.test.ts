import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { buildLayaBatchRequest, parseLayaBatchReply } from "../src/visibility/judge/laya-batch";
import { layaConfigFromEnv, makeLayaJudge, type LayaConfig } from "../src/visibility/judge/laya";
import type { JudgeInput } from "../src/visibility/judge/llm";

const input: JudgeInput = {
  answerText: "Unlike Halo, which is known to sting, Lumen is gentle.",
  entities: [
    { key: "e1", name: "Lumen", passages: [{ id: "p1", text: "Unlike Halo, which is known to sting, Lumen is gentle." }] },
    { key: "e2", name: "Halo", passages: [{ id: "p1", text: "Unlike Halo, which is known to sting, Lumen is gentle." }, { id: "p2", text: "Halo also costs more." }] },
  ],
};
const cfg = <V extends "company7" | "two_stage">(variant: V): LayaConfig & { variant: V } => ({ baseUrl: "http://127.0.0.1:8000", evidence: false, variant, timeoutMs: 100 });
const real = JSON.parse(readFileSync(new URL("../fixtures/visibility/laya-real-batch-response.json", import.meta.url), "utf8"));
const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
const BOOLEAN = ["true", "false", "yes", "no"];

describe("config", () => {
  it("reads VIS_LAYA_VARIANT and defaults to the shared-state request", () => {
    expect(layaConfigFromEnv({ VIS_LAYA: "1" }).variant).toBe("shared");
    expect(layaConfigFromEnv({ VIS_LAYA: "1", VIS_LAYA_VARIANT: "company7" }).variant).toBe("company7");
    expect(layaConfigFromEnv({ VIS_LAYA: "1", VIS_LAYA_VARIANT: "two_stage" }).variant).toBe("two_stage");
    expect(() => layaConfigFromEnv({ VIS_LAYA: "1", VIS_LAYA_VARIANT: "magic" })).toThrow(/VIS_LAYA_VARIANT/);
  });
});

describe("company7 request", () => {
  const { body, keys } = buildLayaBatchRequest(input, cfg("company7"), "typed-decisions");
  it("sends one state per company, each holding only that company's excerpts", () => {
    expect(keys).toEqual(["e1", "e2"]);
    expect(body.states).toHaveLength(2);
    expect(body.states[0]).toEqual({ company: "Lumen", excerpt: "Unlike Halo, which is known to sting, Lumen is gentle." });
    expect(body.states[1].company).toBe("Halo");
    expect(body.states[1].excerpt).toContain("Halo also costs more.");
    expect(body.model).toBe("typed-decisions");
  });
  it("asks one question with the seven semantic verdicts, written about the state's own fields", () => {
    expect(Object.keys(body.questions)).toEqual(["verdict"]);
    const q = body.questions.verdict;
    expect(Object.keys(q.criteria)).toEqual(["positive", "neutral", "negative", "mixed", "other_meaning", "other_company", "no_info"]);
    expect(q.instructions).toContain("`excerpt`");
    expect(q.instructions).toContain("`company`");
    for (const l of Object.keys(q.criteria)) expect(BOOLEAN).not.toContain(l.toLowerCase());
  });
});

describe("two_stage request", () => {
  const { body } = buildLayaBatchRequest(input, cfg("two_stage"), "multilingual");
  it("asks a four-way relation question and a four-way stance question", () => {
    expect(Object.keys(body.questions)).toEqual(["relation", "stance"]);
    expect(Object.keys(body.questions.relation.criteria)).toEqual(["company", "other_meaning", "other_company", "not_discussed"]);
    expect(Object.keys(body.questions.stance.criteria)).toEqual(["positive", "neutral", "negative", "mixed"]);
    expect(body.model).toBe("multilingual");
    for (const q of Object.values(body.questions)) for (const l of Object.keys(q.criteria)) expect(BOOLEAN).not.toContain(l.toLowerCase());
  });
});

describe("a state that does not fit", () => {
  it("is flagged so the judge leaves the answer unjudged without calling the server", async () => {
    const huge: JudgeInput = { answerText: "x", entities: [{ key: "e1", name: "Lumen", passages: [{ id: "p1", text: "Lumen " + "word ".repeat(2000) }] }] };
    expect(buildLayaBatchRequest(huge, cfg("two_stage"), "typed-decisions").fits).toBe(false);
    const fetchFn = vi.fn();
    expect(await makeLayaJudge({ ...cfg("two_stage"), fetchFn: fetchFn as never })(huge, {})).toEqual({ kind: "unavailable", cause: "truncated" });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("two_stage reply (a real laya-serve batch reply, recorded 2026-11-11)", () => {
  const req = buildLayaBatchRequest(input, cfg("two_stage"), "typed-decisions");
  it("combines relation and stance into one verdict distribution per company", () => {
    const r = parseLayaBatchReply(real, req, "two_stage", 0.5);
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    const lumen = r.results[0];
    expect(lumen.key).toBe("e1");
    expect(lumen.mentionProb).toBeCloseTo(0.3201, 4); // P(relation = company)
    expect(lumen.probs!.positive).toBeCloseTo(0.3201 * 0.5377, 4);
    expect(lumen.probs!.other_company).toBeCloseTo(0.3399, 4);
    expect(lumen.probs!.no_info).toBeCloseTo(0.1623, 4);
    expect(Object.values(lumen.probs!).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 3);
    expect(lumen.verdict).toBe("other_company"); // below the 0.5 mention threshold
    expect(lumen.confidence).toBeCloseTo(0.3399, 4);
    expect(r.usage).toEqual({ inputTokens: 348, outputTokens: 0 });
  });
  it("turns the same answer into a mention at a 0.3 threshold, choosing the best stance", () => {
    const r = parseLayaBatchReply(real, req, "two_stage", 0.3);
    if (r.kind !== "ok") throw new Error("expected ok");
    expect(r.results[0].verdict).toBe("positive");
    expect(r.results[0].passageId).toBeNull();
  });
  it("is unavailable when the server reports a truncated state, a missing result, or a bad shape", () => {
    const cut = JSON.parse(JSON.stringify(real));
    cut.results[1].usage.truncated = true;
    expect(parseLayaBatchReply(cut, req, "two_stage", 0.5)).toEqual({ kind: "unavailable", cause: "truncated" });
    expect(parseLayaBatchReply({ results: [real.results[0]] }, req, "two_stage", 0.5).kind).toBe("unavailable");
    expect(parseLayaBatchReply({ nope: 1 }, req, "two_stage", 0.5)).toEqual({ kind: "unavailable", cause: "schema" });
  });
});

describe("company7 reply", () => {
  const probs = (o: Record<string, number>) => ({ positive: 0, neutral: 0, negative: 0, mixed: 0, other_meaning: 0, other_company: 0, no_info: 0, ...o });
  const reply = {
    results: [
      { answers: { verdict: { choice: "positive", probabilities: probs({ positive: 0.7, neutral: 0.1, no_info: 0.2 }), answer_confidence: 0.7 } }, usage: { input_tokens: 50, output_tokens: 0, truncated: false } },
      { answers: { verdict: { choice: "negative", probabilities: probs({ negative: 0.6, no_info: 0.4 }), answer_confidence: 0.6 } }, usage: { input_tokens: 60, output_tokens: 0, truncated: false } },
    ],
    total_usage: { input_tokens: 110, output_tokens: 0 },
  };
  it("reads one verdict per company, in request order", () => {
    const req = buildLayaBatchRequest(input, cfg("company7"), "typed-decisions");
    const r = parseLayaBatchReply(reply, req, "company7", 0.5);
    if (r.kind !== "ok") throw new Error("expected ok");
    expect(r.results.map((x) => [x.key, x.verdict])).toEqual([["e1", "positive"], ["e2", "negative"]]);
    expect(r.results[1].mentionProb).toBeCloseTo(0.6, 6);
  });
});

describe("judge", () => {
  it("posts one batch request to /v1/systemone/batch and chooses the checkpoint from the language", async () => {
    const fetchFn = vi.fn(async (_u: string, _i: RequestInit) => res(200, real));
    const out = await makeLayaJudge({ ...cfg("two_stage"), fetchFn: fetchFn as unknown as typeof fetch })({ ...input, lang: "fr" }, {});
    expect(out.kind).toBe("ok");
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:8000/v1/systemone/batch");
    expect(JSON.parse(String(init.body)).model).toBe("multilingual");
  });
  it("is unavailable on an HTTP error without leaking the body", async () => {
    const j = makeLayaJudge({ ...cfg("company7"), apiKey: "k-secret", fetchFn: (async () => res(500, { detail: "k-secret" })) as unknown as typeof fetch });
    expect(await j(input, {})).toEqual({ kind: "unavailable", cause: "http_500" });
  });
});
