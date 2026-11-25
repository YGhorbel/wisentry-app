// Founder chat step 6, live mode of eval:router, tested with fake models only: no key, no network, no spend.
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import type { Agent } from "@mastra/core/agent";
import { describe, expect, it } from "vitest";
import bars from "../evals/router-bars.json";
import { main } from "../scripts/eval-router";
import { makeChoose } from "../src/ask-router/choose";
import { frozenAsks } from "../src/ask-router/eval";
import { FALLBACK_SENTINEL, LIVE_STRUCTURED_OUTPUT, liveGuards, pickedId, predictedOf, routerExactScorer, scoreLive } from "../src/ask-router/live-eval";
import { FREE_EVAL_LABEL } from "../src/evals/free-label";
import { assertNoSilentTraining } from "../src/free-models";
import { assertBedrockOnly } from "../src/models";
import { promptFingerprint } from "../src/gate/fingerprint";

const SRC = new URL("../src/", import.meta.url).pathname;
// No FREE_MODE_ALLOW_TRAINING_PROVIDERS: the live run checks training only on the router chain, the one chain it calls.
const FREE_ENV = { MODEL_PROVIDER_MODE: "free", GROQ_API_KEY: "test", OPENROUTER_API_KEY: "test", DEPLOY_ENV: "development" };

/** A fake model that answers reply(n) on its n-th call and counts the calls. Nothing leaves the process. */
function fakeModel(reply: (n: number) => string, opts: { throwAt?: number } = {}) {
  const prompts: string[] = [];
  const usage = { inputTokens: { total: 3 }, outputTokens: { total: 4 } };
  const finish = { unified: "stop", raw: "stop" };
  const next = (o: { prompt: unknown }) => {
    const n = prompts.length;
    prompts.push(JSON.stringify(o.prompt));
    if (opts.throwAt === n) throw new Error("provider down");
    return reply(n);
  };
  const model = new MockLanguageModelV4({
    doGenerate: async (o: { prompt: unknown }) => ({ content: [{ type: "text", text: next(o) }], finishReason: finish, usage, warnings: [] }),
    doStream: async (o: { prompt: unknown }) => {
      const text = next(o);
      return { stream: simulateReadableStream({ chunks: [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: text }, { type: "text-end", id: "t" }, { type: "finish", finishReason: finish, usage }] }) };
    },
  } as never);
  return { model, prompts };
}

const asks = frozenAsks();
const right = (n: number) => JSON.stringify({ widgetId: asks[n]!.widgetId });

async function live(env: Record<string, string>, model: ReturnType<typeof fakeModel>["model"]) {
  const out: string[] = [], err: string[] = [];
  const outDir = mkdtempSync(join(tmpdir(), "router-live-"));
  const code = await main(["--live"], { out: (s) => out.push(s), err: (s) => err.push(s), env, model: model as never, paceMs: 0, outDir, now: () => new Date("2026-11-25T10:00:00Z") });
  const files = readdirSync(outDir);
  const report = files.length ? JSON.parse(readFileSync(join(outDir, files[0]!), "utf8")) : undefined;
  return { code, out, err, files, report, text: [...out, ...err, ...(files.length ? [readFileSync(join(outDir, files[0]!), "utf8")] : [])].join("\n") };
}

const noAskText = (text: string) => { for (const a of asks) expect(text).not.toContain(a.text); };

describe("eval:router --live with a fake model", () => {
  it("goes through runEvals once per frozen ask and, on a pass, writes the current fingerprint for the prompt lock", async () => {
    const f = fakeModel(right);
    const r = await live(FREE_ENV, f.model);
    expect(r.code).toBe(0);
    expect(f.prompts).toHaveLength(50);
    expect(f.prompts[0]).toContain("<ask>");
    expect(r.files).toEqual([`eval-router-live-${new Date("2026-11-25T10:00:00Z").getTime().toString(36)}.json`]);
    // The fields prompt-lock:update reads: eval, date, note, and a fingerprint equal to promptFingerprint(src).combined.
    expect(r.report.eval).toBe("router-live");
    expect(r.report.date).toBe("2026-11-25");
    expect(r.report.note).toMatch(/50\/50 exact/);
    expect(r.report.fingerprint).toBe(promptFingerprint(SRC).combined);
    expect(r.report.pass).toBe(true);
    expect(r.report.asks.correct).toBe(50);
    expect(r.report.asks.ci[0]).toBeGreaterThanOrEqual(bars["live.asks.exact_lo"]);
    expect(r.report.scores["router-exact-id"]).toBe(1);
    expect(r.report.items[0]).toEqual({ id: asks[0]!.id, expected: asks[0]!.widgetId, predicted: asks[0]!.widgetId, score: 1 });
    // Free mode: the label sits on the report, the note and the first printed line.
    expect(r.report.label).toBe(FREE_EVAL_LABEL);
    expect(r.report.provenance.models.map((m: { id: string }) => m.id)).toEqual(["groq/openai/gpt-oss-20b", "groq/openai/gpt-oss-120b", "openrouter/liquid/lfm-3-1.7b:free"]);
    expect(r.report.note).toContain(FREE_EVAL_LABEL);
    expect(r.out[0]).toContain(FREE_EVAL_LABEL);
    expect(r.out.join("\n")).toMatch(/wilson95=\[/);
    noAskText(r.text);
  });

  it("a run under the bar exits 1 and writes no fingerprint, so the prompt lock refuses it", async () => {
    const r = await live(FREE_ENV, fakeModel(() => '{"widgetId":"none"}').model);
    expect(r.code).toBe(1);
    expect(r.report.pass).toBe(false);
    expect(r.report.fingerprint).toBeNull();
    expect(r.report.ranOnFingerprint).toBe(promptFingerprint(SRC).combined);
    expect(r.report.asks.correct).toBe(10); // the 10 none asks
    expect(r.out.join("\n")).toMatch(/FAIL/);
    noAskText(r.text);
  });

  it("prose or an id off the enum is a fallback and never correct, even on a none ask", async () => {
    const r = await live(FREE_ENV, fakeModel((n) => (n % 2 ? "I think none" : '{"widgetId":"kpis"}')).model);
    expect(r.code).toBe(1);
    expect(r.report.asks.correct).toBe(0);
    expect(r.report.asks.failures.fallback).toBe(50);
    expect(r.report.items.every((i: { predicted: string; score: number }) => i.predicted === "fallback" && i.score === 0)).toBe(true);
    expect(r.text).not.toContain(FALLBACK_SENTINEL + "\",\"score\":1");
  });

  it("a model error stops the run with its class only and writes no file", async () => {
    const f = fakeModel(right, { throwAt: 3 });
    const r = await live(FREE_ENV, f.model);
    expect(r.code).toBe(1);
    expect(r.files).toEqual([]);
    expect(r.err.join("\n")).toMatch(/stopped after 3 of 50 asks/);
    expect(r.err.join("\n")).not.toMatch(/provider down/);
    noAskText(r.text);
  });
});

describe("eval:router --live guards, before any call", () => {
  const refused = async (env: Record<string, string>, msg: RegExp) => {
    const f = fakeModel(right);
    const r = await live(env, f.model);
    expect(r.code).toBe(2);
    expect(f.prompts).toEqual([]);
    expect(r.files).toEqual([]);
    expect(r.err.join("\n")).toMatch(msg);
  };
  it("refuses DEPLOY_ENV=production", () => refused({ ...FREE_ENV, DEPLOY_ENV: "production", FREE_MODE_ALLOW_TRAINING_PROVIDERS: "" }, /production/));
  it("free mode refuses a Bedrock router", () => refused({ ...FREE_ENV, MODEL_ROUTER: "bedrock/amazon.nova-lite-v1:0" }, /allowlist|Bedrock/));
  it("free mode refuses a run with no keys", () => refused({ MODEL_PROVIDER_MODE: "free", DEPLOY_ENV: "development" }, /no free provider key/));
  it("bedrock mode keeps the Bedrock-only guard: a non-Bedrock router is refused", () => refused({ MODEL_ROUTER: "groq/openai/gpt-oss-20b" }, /MODEL_ROUTER must be a bedrock/));
  it("bedrock mode needs AWS credentials", () => refused({}, /AWS credentials are missing/));
  it("free mode needs no training opt-in: only the router chain is checked, and it holds no training vendor", () => {
    expect(liveGuards(FREE_ENV)).toEqual(["groq/openai/gpt-oss-20b", "groq/openai/gpt-oss-120b", "openrouter/liquid/lfm-3-1.7b:free"]);
  });
  it("the server boot guard is not scoped: the same env still stops boot on the training chains", () => {
    expect(() => assertBedrockOnly(FREE_ENV)).toThrow(/strong chain/);
    expect(() => assertNoSilentTraining(FREE_ENV)).toThrow(/strong chain/);
  });
  it("the opt-in set outside development is still refused", () => refused({ ...FREE_ENV, DEPLOY_ENV: "staging", FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true" }, /allowed only with DEPLOY_ENV=development/));
  it("every MODEL_* override is still checked against the allowlist, not only the router's", () => refused({ ...FREE_ENV, MODEL_JUDGE: "openrouter/nvidia/nemotron-paid" }, /MODEL_JUDGE must be an OpenRouter :free id/));
  it("a training writer override outside development is still refused", () => refused({ ...FREE_ENV, DEPLOY_ENV: "staging", MODEL_MID: "openrouter/google/gemma-4-31b-it:free" }, /MODEL_MID names a google model/));
  it("the router and Verifier chains must still differ in family", () => refused({ ...FREE_ENV, MODEL_ROUTER: "openrouter/google/gemma-4-31b-it:free" }, /router chain shares the model family "google-gemma" with the verifier chain/));
  it("free mode returns the router's own chain, and bedrock mode the router id", () => {
    expect(liveGuards({ ...FREE_ENV, MODEL_ROUTER: "groq/openai/gpt-oss-120b" })).toEqual(["groq/openai/gpt-oss-120b"]);
    expect(liveGuards({ AWS_PROFILE: "test", AWS_REGION: "us-east-1" })).toEqual(["bedrock/amazon.nova-lite-v1:0"]);
  });
});

describe("router-exact-id Quick Check", () => {
  const reply = (so: unknown) => [{ role: "assistant", content: { format: 2, parts: [], metadata: { structuredOutput: so } } }];
  it("scores 1 on the exact id, 0 on another id or the fallback sentinel", async () => {
    expect((await routerExactScorer.run({ input: [] as never, output: reply({ widgetId: "share" }) as never, groundTruth: "share" })).score).toBe(1);
    expect((await routerExactScorer.run({ input: [] as never, output: reply({ widgetId: "none" }) as never, groundTruth: "share" })).score).toBe(0);
    expect((await routerExactScorer.run({ input: [] as never, output: reply({ widgetId: FALLBACK_SENTINEL }) as never, groundTruth: "none" })).score).toBe(0);
    expect((await routerExactScorer.run({ input: [] as never, output: [] as never, groundTruth: "none" })).score).toBe(0);
  });
  it("is not scorable without an expected label", async () => {
    const r = await routerExactScorer.run({ input: [] as never, output: reply({ widgetId: "share" }) as never });
    expect(r.notScorable).toBeTruthy();
    expect(r.score).toBeUndefined();
  });
  it("reads the last structured output and rejects ids off the enum", () => {
    expect(pickedId([...reply({ widgetId: "share" }), ...reply({ widgetId: "sentiment" })])).toBe("sentiment");
    expect(pickedId(reply({ widgetId: "kpis" }))).toBeNull();
    expect(pickedId("text")).toBeNull();
  });
});

describe("the live call mirrors production", () => {
  it("uses makeChoose's structured output, except a fallback value that can never be correct", async () => {
    let seen: Record<string, unknown> | undefined;
    const spy = { generate: async (_: unknown, o: { structuredOutput: Record<string, unknown> }) => { seen = o.structuredOutput; return { object: { widgetId: "share" }, steps: [] }; } } as unknown as Agent;
    await makeChoose(spy)("x");
    const { fallbackValue: prodFallback, ...prod } = seen!;
    const { fallbackValue: liveFallback, ...liveRest } = LIVE_STRUCTURED_OUTPUT;
    expect(liveRest).toEqual(prod);
    expect(prodFallback).toEqual({ widgetId: "none" });
    expect(liveFallback).toEqual({ widgetId: FALLBACK_SENTINEL });
  });
  it("maps results like makeChoose: tripwire, budget, fallback, id", () => {
    expect(predictedOf({ tripwire: { metadata: { rule: "budget" } } })).toBe("budget");
    expect(predictedOf({ tripwire: { metadata: { rule: "other" } } })).toBe("tripwire");
    expect(predictedOf({ object: { widgetId: "none" }, usedFallbackValue: true })).toBe("fallback");
    expect(predictedOf({ object: { widgetId: "kpis" } })).toBe("fallback");
    expect(predictedOf({ object: { widgetId: "share" } })).toBe("share");
  });
  it("scores exact match with a Wilson interval and none precision and recall", () => {
    const s = scoreLive([
      { id: "a01", expected: "share", predicted: "share", score: 1 },
      { id: "a02", expected: "none", predicted: "none", score: 1 },
      { id: "a03", expected: "sentiment", predicted: "none", score: 0 },
      { id: "a04", expected: "none", predicted: "fallback", score: 0 },
    ]);
    expect(s.correct).toBe(2);
    expect(s.exact).toBe(0.5);
    expect(s.ci?.[0]).toBeLessThan(0.5);
    expect(s.none).toEqual({ precision: 0.5, recall: 0.5 });
    expect(s.failures.fallback).toBe(1);
    expect(s.confusion.none).toEqual({ none: 1, fallback: 1 });
  });
});
