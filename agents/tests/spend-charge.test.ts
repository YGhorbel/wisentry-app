import { describe, expect, it } from "vitest";
import { charged } from "../src/spend/charge";
import { holdUsdFromEnv } from "../src/spend/config";
import { memorySpendStore } from "../src/spend/store";

const T0 = new Date("2026-11-17T10:00:00Z");
const MODEL = "bedrock/deepseek.v3.2";
const mk = (caps = { projectUsd: 5, totalUsd: 50 }) => { const store = memorySpendStore(); return { store, deps: { store, clock: () => T0, caps, defaultModelId: MODEL } }; };
const input = { projectId: "p1", runKind: "onboarding", holdUsd: 0.05, estimate: { inputTokens: 2000, outputTokens: 500 } };
const freeRoom = (d: ReturnType<typeof mk>) => d.store.hold({ runId: "other", projectId: "p1", usd: 4.99, day: T0.toISOString().slice(0, 10), projectDayCapUsd: 50, totalDayCapUsd: 50, month: "2026-11", projectCapUsd: 5, totalCapUsd: 50, now: T0, ttlMs: 1000 });

describe("charged: one small model call charged to the monthly record", () => {
  it("runs the call, writes one spend event priced from the usage and releases the hold", async () => {
    const d = mk();
    const r = await charged(d.deps, input, async () => ({ text: "x", usage: { inputTokens: 1000, outputTokens: 200 } }), (v) => v.usage);
    expect(r).toMatchObject({ ok: true });
    expect(await d.store.monthSpend("p1", "2026-11")).toBeCloseTo((1000 / 1e6) * 0.62 + (200 / 1e6) * 1.85, 8);
    expect((await d.store.events("p1"))[0]).toMatchObject({ runKind: "onboarding", kind: "model", modelId: MODEL });
    expect((await freeRoom(d)).ok).toBe(true); // the hold is gone
  });
  it("does not call the model when the project is over its monthly limit", async () => {
    const d = mk();
    await d.store.append({ projectId: "p1", runKind: "report", runId: "old", kind: "paid", inputTokens: 0, outputTokens: 0, usd: 4.99, at: T0 });
    let called = 0;
    const r = await charged(d.deps, input, async () => { called++; return { usage: undefined }; }, (v) => v.usage);
    expect(r).toMatchObject({ ok: false, reason: "monthly_cap" });
    expect(called).toBe(0);
  });
  it("does not call the model when the overall limit is reached", async () => {
    const d = mk({ projectUsd: 5, totalUsd: 0.01 });
    const r = await charged(d.deps, input, async () => ({ usage: undefined }), (v) => v.usage);
    expect(r).toMatchObject({ ok: false, reason: "total_cap" });
  });
  it("refuses when the call's own estimate does not fit its hold", async () => {
    const d = mk();
    let called = 0;
    const r = await charged(d.deps, { ...input, holdUsd: 0.000001 }, async () => { called++; return { usage: undefined }; }, (v) => v.usage);
    expect(r).toMatchObject({ ok: false, reason: "monthly_cap" });
    expect(called).toBe(0);
    expect(await d.store.monthSpend("p1", "2026-11")).toBe(0);
  });
  it("releases the hold and rethrows when the call throws", async () => {
    const d = mk();
    await expect(charged(d.deps, input, async () => { throw new Error("boom"); }, () => undefined)).rejects.toThrow("boom");
    expect((await freeRoom(d)).ok).toBe(true);
  });
  it("just calls through when no spend record is wired", async () => {
    expect(await charged(undefined, input, async () => 7, () => undefined)).toEqual({ ok: true, value: 7 });
  });
  it("prices a model passed on the call, not the default", async () => {
    const d = mk();
    await charged(d.deps, { ...input, modelId: "bedrock/us.anthropic.claude-sonnet-4-6" }, async () => ({ usage: { inputTokens: 1000, outputTokens: 0 } }), (v) => v.usage);
    expect(await d.store.monthSpend("p1", "2026-11")).toBeCloseTo((1000 / 1e6) * 3.3, 8);
  });
});

describe("hold sizes from the environment", () => {
  it("uses the default, a valid override, and ignores junk", () => {
    expect(holdUsdFromEnv({}, "SPEND_HOLD_USD_ONBOARDING", 0.05)).toBe(0.05);
    expect(holdUsdFromEnv({ SPEND_HOLD_USD_ONBOARDING: "0.2" }, "SPEND_HOLD_USD_ONBOARDING", 0.05)).toBe(0.2);
    expect(holdUsdFromEnv({ SPEND_HOLD_USD_ONBOARDING: "abc" }, "SPEND_HOLD_USD_ONBOARDING", 0.05)).toBe(0.05);
    expect(holdUsdFromEnv({ SPEND_HOLD_USD_ONBOARDING: "0" }, "SPEND_HOLD_USD_ONBOARDING", 0.05)).toBe(0.05);
  });
});
