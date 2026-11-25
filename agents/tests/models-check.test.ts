import { afterEach, describe, expect, it, vi } from "vitest";
import { checkModels, freeChainsSummary, idsToCheck, logFreeChains } from "../src/models-check";
import { assertBedrockOnly } from "../src/models";

const err = (o: Record<string, unknown>) => Object.assign(new Error("prompt: my secret idea, key sk-123"), o);
const KEYS = { MODEL_PROVIDER_MODE: "free", FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true", OPENROUTER_API_KEY: "sk-or-secret", GROQ_API_KEY: "gsk-secret", GOOGLE_GENERATIVE_AI_API_KEY: "g-secret" };

afterEach(() => { vi.restoreAllMocks(); });

describe("checkModels", () => {
  it("calls each id once, in order, and classifies alive, dead, unavailable, rate limited, too large and other", async () => {
    const calls: string[] = [];
    const outcome: Record<string, unknown> = {
      "a/dead": err({ statusCode: 404 }), "a/gone": err({ statusCode: 410 }), "a/busy": err({ statusCode: 503 }), "a/slow": err({ name: "TimeoutError" }),
      "a/limit": err({ statusCode: 429 }), "a/big": err({ statusCode: 413 }), "a/bad": err({ statusCode: 400 }),
    };
    const ids = ["a/ok", ...Object.keys(outcome)];
    const results = await checkModels({ ids, probe: async (id) => { calls.push(id); if (outcome[id]) throw outcome[id]; }, log: () => {}, now: () => 0 });
    expect(calls).toEqual(ids);
    expect(Object.fromEntries(results.map((r) => [r.id, r.status]))).toEqual({
      "a/ok": "alive", "a/dead": "dead", "a/gone": "dead", "a/busy": "unavailable", "a/slow": "unavailable", "a/limit": "rate_limited", "a/big": "too_large", "a/bad": "error",
    });
  });
  it("gives up on a probe that hangs past the timeout and reports it unavailable", async () => {
    const results = await checkModels({ ids: ["a/hang"], probe: (_id, signal) => new Promise((_, rej) => signal.addEventListener("abort", () => rej(signal.reason))), log: () => {}, timeoutMs: 20 });
    expect(results[0].status).toBe("unavailable");
  });
  it("logs the id, the status and the time only: never an error message, a prompt or a key", async () => {
    const log: unknown[] = [];
    await checkModels({ ids: ["a/x", "b/y"], probe: async (id) => { if (id === "a/x") throw err({ statusCode: 404 }); }, log: (e) => log.push(e) });
    const text = JSON.stringify(log);
    expect(text).not.toMatch(/secret|sk-123|prompt/);
    expect(log[0]).toMatchObject({ msg: "models.check", id: "a/x", status: "dead" });
    expect(Object.keys(log[0] as object).sort()).toEqual(["id", "ms", "msg", "status"]);
  });
});

describe("idsToCheck and the boot log", () => {
  it("checks each chain's first model by default, once each, and every member with all", () => {
    const heads = idsToCheck(KEYS);
    expect(heads).toEqual([...new Set(heads)]);
    expect(heads).toContain("groq/openai/gpt-oss-20b");
    expect(heads).toContain("openrouter/inclusionai/ling-3.2-flash:free");
    const all = idsToCheck(KEYS, { all: true });
    expect(all.length).toBeGreaterThan(heads.length);
    expect(all).toContain("openrouter/dots-studio/dots-3-note-preview:free");
    expect(all.some((id) => id.startsWith("google/"))).toBe(false); // Google's own API only in development
    expect(idsToCheck({ ...KEYS, DEPLOY_ENV: "development" }, { all: true })).toContain("google/gemma-4-31b-it");
  });
  it("the boot log names the chains by id, never a key value", () => {
    const log: unknown[] = [];
    logFreeChains(KEYS, (e) => log.push(e));
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ msg: "free chains", chains: freeChainsSummary(KEYS) });
    expect(JSON.stringify(log)).not.toMatch(/secret/);
    expect(freeChainsSummary(KEYS).strong.length).toBeGreaterThanOrEqual(3);
  });
  it("assertBedrockOnly logs the free chains only for the process environment, the boot call", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    assertBedrockOnly({ ...KEYS, DEPLOY_ENV: "development" }); // the training opt-in in KEYS is refused outside development
    expect(info).not.toHaveBeenCalled();
  });
});
