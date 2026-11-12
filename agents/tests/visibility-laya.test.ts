import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { buildLayaRequest, layaConfigFromEnv, makeLayaJudge, modelFor as layaModelFor, parseLayaReply, VERDICT_LABELS, type LayaConfig } from "../src/visibility/judge/laya";
import { judgeAnswers } from "../src/visibility/judge/run";
import type { JudgeInput } from "../src/visibility/judge/llm";
import { promptHash } from "../src/visibility/seed";
import { memoryVisStore } from "../src/visibility/store-memory";
import { newAnswerId, newEntityId, newPromptId } from "../src/visibility/types";

const cfg: LayaConfig = { baseUrl: "http://127.0.0.1:8000", evidence: true, timeoutMs: 100 };
const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
const input: JudgeInput = {
  answerText: "Lumen is gentle and well liked. Halo is stronger but pricier.",
  entities: [
    { key: "e1", name: "Lumen", passages: [{ id: "p1", text: "Lumen is gentle and well liked." }] },
    { key: "e2", name: "Halo", passages: [{ id: "p1", text: "Halo is stronger but pricier." }, { id: "p2", text: "A second excerpt about Halo that is long enough to need cutting down to twelve words at most for the label." }] },
  ],
};
const probs = (o: Record<string, number>) => ({ positive: 0, neutral: 0, negative: 0, mixed: 0, other_meaning: 0, other_company: 0, no_info: 0, ...o });
const reply = {
  answers: {
    e1__verdict: { choice: "positive", probabilities: probs({ positive: 0.8, neutral: 0.1, no_info: 0.1 }), confidence: 0.01, answer_confidence: 0.8 },
    e1__evidence: { choice: "p1", probabilities: { p1: 1 }, confidence: 1, answer_confidence: 1 },
    e2__verdict: { choice: "neutral", probabilities: probs({ neutral: 0.55, no_info: 0.3, negative: 0.15 }), confidence: 0.5, answer_confidence: 0.55 },
    e2__evidence: { choice: "p2", probabilities: { p1: 0.4, p2: 0.6 }, confidence: 0.2, answer_confidence: 0.6 },
  },
  usage: { input_tokens: 120, output_tokens: 0 },
};

describe("config", () => {
  it("refuses to run without VIS_LAYA=1", () => {
    expect(() => layaConfigFromEnv({})).toThrow(/VIS_LAYA/);
    expect(() => layaConfigFromEnv({ VIS_LAYA: "0" })).toThrow(/VIS_LAYA/);
  });
  it("defaults to the local server and refuses a non-loopback address unless allowed", () => {
    expect(layaConfigFromEnv({ VIS_LAYA: "1" }).baseUrl).toBe("http://127.0.0.1:8000");
    expect(layaConfigFromEnv({ VIS_LAYA: "1", VIS_LAYA_URL: "http://localhost:9000/" }).baseUrl).toBe("http://localhost:9000");
    expect(() => layaConfigFromEnv({ VIS_LAYA: "1", VIS_LAYA_URL: "http://laya.example.com:8000" })).toThrow(/loopback/);
    expect(layaConfigFromEnv({ VIS_LAYA: "1", VIS_LAYA_URL: "http://10.0.0.5:8000", VIS_LAYA_ALLOW_REMOTE: "1" }).baseUrl).toBe("http://10.0.0.5:8000");
    expect(() => layaConfigFromEnv({ VIS_LAYA: "1", VIS_LAYA_URL: "ftp://127.0.0.1" })).toThrow();
  });
  it("can turn the evidence question off", () => {
    expect(layaConfigFromEnv({ VIS_LAYA: "1", VIS_LAYA_EVIDENCE: "0" }).evidence).toBe(false);
    expect(layaConfigFromEnv({ VIS_LAYA: "1" }).evidence).toBe(true);
  });
});

describe("request", () => {
  it("asks a verdict and an evidence question per entity, on one shared state of the excerpts", () => {
    const { body, keys } = buildLayaRequest(input, cfg);
    expect(Object.keys(body.questions).sort()).toEqual(["e1__evidence", "e1__verdict", "e2__evidence", "e2__verdict"]);
    expect(keys).toEqual(["e1", "e2"]);
    expect(body.state.text).toContain("Lumen is gentle and well liked.");
    expect(body.state.text).toContain("Halo is stronger but pricier.");
    expect(body.questions.e1__verdict.instructions).toContain('"Lumen"');
    expect(body.questions.e2__verdict.instructions).toContain('"Halo"');
  });
  it("uses semantic labels: seven verdicts, never true, false, yes or no", () => {
    const { body } = buildLayaRequest(input, cfg);
    const v = body.questions.e1__verdict;
    expect(Object.keys(v.criteria)).toEqual(["positive", "neutral", "negative", "mixed", "other_meaning", "other_company", "no_info"]);
    expect(Object.keys(VERDICT_LABELS)).toHaveLength(7);
    for (const q of Object.values(body.questions)) for (const label of Object.keys(q.criteria)) expect(["true", "false", "yes", "no"]).not.toContain(label.toLowerCase());
  });
  it("keeps the option budget: at most 6 passage options, each described by at most 12 words", () => {
    const many: JudgeInput = { answerText: "x", entities: [{ key: "e1", name: "Lumen", passages: Array.from({ length: 12 }, (_, i) => ({ id: `p${i + 1}`, text: `Lumen sentence number ${i} ${"word ".repeat(30)}` })) }] };
    const { body } = buildLayaRequest(many, cfg);
    const ev = body.questions.e1__evidence;
    expect(Object.keys(ev.criteria)).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
    for (const d of Object.values(ev.criteria)) expect(d.split(/\s+/).length).toBeLessThanOrEqual(12);
  });
  it("drops the evidence question when it is switched off", () => {
    const { body } = buildLayaRequest(input, { ...cfg, evidence: false });
    expect(Object.keys(body.questions).sort()).toEqual(["e1__verdict", "e2__verdict"]);
  });
  it("picks the checkpoint from the language: typed-decisions for English, multilingual otherwise", () => {
    expect(layaModelFor(undefined)).toBe("typed-decisions");
    expect(layaModelFor("en")).toBe("typed-decisions");
    expect(layaModelFor("en-US")).toBe("typed-decisions");
    expect(layaModelFor("fr")).toBe("multilingual");
    expect(layaModelFor("pt-BR")).toBe("multilingual");
    expect(buildLayaRequest({ ...input, lang: "de" }, cfg).body.model).toBe("multilingual");
    expect(buildLayaRequest(input, cfg).body.model).toBe("typed-decisions");
  });
});

describe("reply", () => {
  it("maps probabilities to a verdict and the evidence choice to a passage, gating on answer_confidence", () => {
    const r = parseLayaReply(reply, buildLayaRequest(input, cfg), input, 0.5);
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    const e1 = r.results.find((x) => x.key === "e1")!;
    expect(e1).toMatchObject({ verdict: "positive", passageId: "p1" });
    expect(e1.confidence).toBe(0.8); // answer_confidence, not the 0.01 "confidence"
    expect(e1.mentionProb).toBeCloseTo(0.9, 6);
    const e2 = r.results.find((x) => x.key === "e2")!;
    expect(e2).toMatchObject({ verdict: "neutral", passageId: "p2" });
    expect(r.usage).toEqual({ inputTokens: 120, outputTokens: 0 });
  });
  it("decides a mention from the summed probability of the four sentiment verdicts", () => {
    const low = { ...reply, answers: { ...reply.answers, e1__verdict: { choice: "no_info", probabilities: probs({ positive: 0.2, neutral: 0.15, negative: 0.05, no_info: 0.6 }), confidence: 0.5, answer_confidence: 0.6 } } };
    const at05 = parseLayaReply(low, buildLayaRequest(input, cfg), input, 0.5);
    const at03 = parseLayaReply(low, buildLayaRequest(input, cfg), input, 0.3);
    if (at05.kind !== "ok" || at03.kind !== "ok") throw new Error("expected ok");
    expect(at05.results[0]).toMatchObject({ verdict: "no_info" }); // 0.4 < 0.5
    expect(at03.results[0]).toMatchObject({ verdict: "positive" }); // 0.4 >= 0.3: best of the four
    expect(at03.results[0].mentionProb).toBeCloseTo(0.4, 6);
  });
  it("ignores a passage id it did not send, leaving the first-passage fallback to the run", () => {
    const odd = { ...reply, answers: { ...reply.answers, e1__evidence: { choice: "p9", probabilities: { p9: 1 }, answer_confidence: 1 } } };
    const r = parseLayaReply(odd, buildLayaRequest(input, cfg), input, 0.5);
    if (r.kind !== "ok") throw new Error("expected ok");
    expect(r.results[0].passageId).toBeNull();
  });
  it("reports unavailable for a missing answer, a bad shape, or a truncated state", () => {
    const miss = { ...reply, answers: { e1__verdict: reply.answers.e1__verdict } };
    expect(parseLayaReply(miss, buildLayaRequest(input, cfg), input, 0.5).kind).toBe("unavailable");
    expect(parseLayaReply({ nope: 1 }, buildLayaRequest(input, cfg), input, 0.5)).toEqual({ kind: "unavailable", cause: "schema" });
    expect(parseLayaReply({ ...reply, usage: { input_tokens: 1, output_tokens: 0, truncated: true } }, buildLayaRequest(input, cfg), input, 0.5)).toEqual({ kind: "unavailable", cause: "truncated" });
  });
});

describe("judge", () => {
  it("posts to /v1/systemone with a bearer only when a key is set, and returns results", async () => {
    const fetchFn = vi.fn(async (_u: string, _i: RequestInit) => res(200, reply));
    const judge = makeLayaJudge({ ...cfg, fetchFn: fetchFn as unknown as typeof fetch });
    expect((await judge(input, {})).kind).toBe("ok");
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:8000/v1/systemone");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();
    const keyed = makeLayaJudge({ ...cfg, apiKey: "k-secret", fetchFn: fetchFn as unknown as typeof fetch });
    await keyed(input, {});
    expect(((fetchFn.mock.calls[1] as unknown as [string, RequestInit])[1].headers as Record<string, string>).authorization).toBe("Bearer k-secret");
  });
  it("is unavailable on an HTTP error or a refused connection, without leaking the body or the key", async () => {
    const bad = makeLayaJudge({ ...cfg, apiKey: "k-secret", fetchFn: (async () => res(500, { detail: "k-secret leaked" })) as unknown as typeof fetch });
    expect(await bad(input, {})).toEqual({ kind: "unavailable", cause: "http_500" });
    const down = makeLayaJudge({ ...cfg, fetchFn: (async () => { throw new TypeError("connect ECONNREFUSED"); }) as unknown as typeof fetch });
    expect(await down(input, {})).toEqual({ kind: "unavailable", cause: "unreachable" });
  });
  it("is unavailable when the excerpts do not fit the state room", async () => {
    const huge: JudgeInput = { answerText: "x", entities: [{ key: "e1", name: "Lumen", passages: [{ id: "p1", text: "Lumen " + "word ".repeat(2000) }] }] };
    const fetchFn = vi.fn();
    expect(await makeLayaJudge({ ...cfg, fetchFn: fetchFn as never })(huge, {})).toEqual({ kind: "unavailable", cause: "truncated" });
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("works inside judgeAnswers and passes the prompt's language so the multilingual checkpoint is chosen", async () => {
    const store = memoryVisStore();
    const p = "test-laya-1";
    const brand = await store.saveEntity({ id: newEntityId(), projectId: p, kind: "brand", name: "Lumen", domains: [], aliases: [], entityKey: "lumen", source: "brief", enabled: true });
    const prompt = await store.savePrompt({ id: newPromptId(), projectId: p, text: "meilleur sérum", textHash: promptHash("meilleur sérum"), tags: [], systemTags: [], source: "brief", enabled: true, language: "fr" });
    const run = (await store.claimRun({ projectId: p, runKey: "k", triggeredBy: "manual", now: new Date() })) as { runId: string };
    await store.insertAnswer({ id: newAnswerId(), projectId: p, runId: run.runId, promptId: prompt.id, engineId: "chatgpt", surface: "api", modelVersion: "m", jobKey: "j", askedAt: new Date(), day: "2026-11-11", status: "ok", text: "Lumen est très doux.", textHash: "h", citations: [], sources: [], searchQueries: [], inputTokens: 1, outputTokens: 1, costUsd: 0, judgeStatus: "pending" });
    const fetchFn = vi.fn(async (_u: string, _i: RequestInit) => res(200, { answers: { e1__verdict: { choice: "positive", probabilities: probs({ positive: 0.9, no_info: 0.1 }), answer_confidence: 0.9 }, e1__evidence: { choice: "p1", probabilities: { p1: 1 }, answer_confidence: 1 } }, usage: { input_tokens: 10, output_tokens: 0 } }));
    const out = await judgeAnswers({ store, judge: makeLayaJudge({ ...cfg, fetchFn: fetchFn as unknown as typeof fetch }), judgeVersion: "laya:t", judgeModel: "laya", judgeKind: "llm" }, p, run.runId);
    expect(out.judged).toBe(1);
    expect(JSON.parse(String((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body)).model).toBe("multilingual");
    const rows = await store.readMentions(p, (await store.readAnswers(p, { fromDay: "2026-11-01", limit: 5 })).map((a) => a.id));
    expect(rows.find((r) => r.entityId === brand.id)).toMatchObject({ verdict: "positive", quote: "Lumen est très doux." });
  });
});

describe("a real laya-serve reply (recorded 2026-11-11 from typed-decisions, revision 85cc74dd, CPU)", () => {
  const real = JSON.parse(readFileSync(new URL("../fixtures/visibility/laya-real-response.json", import.meta.url), "utf8"));
  const one: JudgeInput = { answerText: "Lumen is gentle and well liked. Halo is stronger but pricier.", entities: [{ key: "e1", name: "Lumen", passages: [{ id: "p1", text: "Lumen is gentle and well liked." }] }] };
  it("matches the shape the adapter reads, including usage.truncated", () => {
    const r = parseLayaReply(real, buildLayaRequest(one, { evidence: false }), one, 0.5);
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(r.results[0]).toMatchObject({ key: "e1", verdict: "positive", passageId: null });
    expect(r.results[0].confidence).toBe(0.4647); // answer_confidence, not the 0.2504 "confidence"
    expect(r.results[0].mentionProb).toBeCloseTo(0.6639, 4);
    expect(r.usage).toEqual({ inputTokens: 118, outputTokens: 0 });
  });
  it("is unavailable when the real server reports a truncated state", () => {
    const cut = { ...real, usage: { ...real.usage, truncated: true } };
    expect(parseLayaReply(cut, buildLayaRequest(one, { evidence: false }), one, 0.5)).toEqual({ kind: "unavailable", cause: "truncated" });
  });
});
