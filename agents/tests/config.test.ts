import { describe, expect, it } from "vitest";
import { readAgentsConfig } from "../src/config";

const ok = { DATABASE_URL: "postgresql://u:p@db:5432/wisentry", MASTRA_INTERNAL_TOKEN: "x".repeat(32) };

describe("readAgentsConfig", () => {
  it("returns settings when everything is set", () => {
    expect(readAgentsConfig(ok)).toEqual({ databaseUrl: ok.DATABASE_URL, internalToken: ok.MASTRA_INTERNAL_TOKEN });
  });
  it("names every missing variable", () => {
    expect(() => readAgentsConfig({})).toThrow(/DATABASE_URL.*MASTRA_INTERNAL_TOKEN/);
  });
  it("rejects a short token", () => {
    expect(() => readAgentsConfig({ ...ok, MASTRA_INTERNAL_TOKEN: "short" })).toThrow(/at least 24/);
  });
  it("never puts secret values in the error", () => {
    try {
      readAgentsConfig({ ...ok, MASTRA_INTERNAL_TOKEN: "short" });
    } catch (e) {
      expect(String(e)).not.toContain("short\"");
      expect(String(e)).not.toContain(ok.DATABASE_URL);
    }
  });
});
