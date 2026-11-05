import { describe, expect, it } from "vitest";
import { assertJudgeIndependent, modelFor, providerOf } from "../src/models";

describe("model tiers", () => {
  it("maps every tier to a router string", () => {
    for (const t of ["cheap", "mid", "strong", "judge"] as const) expect(modelFor(t, {})).toMatch(/^[a-z-]+\/.+/);
  });
  it("lets env override a tier", () => {
    expect(modelFor("cheap", { MODEL_CHEAP: "openrouter/x/y" })).toBe("openrouter/x/y");
  });
  it("judge uses a different provider than the generators by default", () => {
    expect(() => assertJudgeIndependent({})).not.toThrow();
    expect(providerOf(modelFor("judge", {}))).not.toBe(providerOf(modelFor("mid", {})));
  });
  it("throws when the judge shares a provider with a generator", () => {
    expect(() => assertJudgeIndependent({ MODEL_JUDGE: "ollama-cloud/gpt-oss:120b" })).toThrow(/different provider/);
  });
});
