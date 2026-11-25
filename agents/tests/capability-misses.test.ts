// Founder chat step 3: the capability-miss schema and the contract on the memory store. No database, no network, no model.
import { describe, expect, it } from "vitest";
import { CAPABILITY_MISSES_RETENTION_DAYS, CROSS_PROJECT_MIN, MISS_REASONS, MissInputSchema } from "../src/capability/schema";
import { createMemoryCapabilityMissStore } from "../src/capability/store-memory";
import { WIDGET_GROUP_IDS, WIDGETS_DATA } from "../src/registry/widgets-data";
import { runMissStoreContract } from "./capability-misses-contract";

let store = createMemoryCapabilityMissStore();
runMissStoreContract("memory", () => ({
  get store() { return store; },
  project: (tag) => `mem-${tag}`,
  reset: async () => { store = createMemoryCapabilityMissStore(); },
}));

describe("MissInputSchema (ids and enums only, Q3)", () => {
  const ok = { widgetGroup: "cited", closestWidgetId: "citations", reason: "no_match" };

  it("accepts every group plus none, every mirrored widget id plus none, and every reason", () => {
    for (const g of [...WIDGET_GROUP_IDS, "none"]) expect(MissInputSchema.safeParse({ ...ok, widgetGroup: g }).success).toBe(true);
    for (const w of [...WIDGETS_DATA.map((x) => x.id), "none"]) expect(MissInputSchema.safeParse({ ...ok, closestWidgetId: w }).success).toBe(true);
    for (const r of MISS_REASONS) expect(MissInputSchema.safeParse({ ...ok, reason: r }).success).toBe(true);
  });

  it("rejects extra keys: no text, no hash, no user id, no project id", () => {
    for (const extra of [{ text: "my idea" }, { hash: "abc" }, { userId: "u1" }, { projectId: "p1" }]) {
      expect(MissInputSchema.safeParse({ ...ok, ...extra }).success).toBe(false);
    }
  });

  it("rejects unknown enum values and missing keys", () => {
    expect(MissInputSchema.safeParse({ ...ok, widgetGroup: "other" }).success).toBe(false);
    expect(MissInputSchema.safeParse({ ...ok, closestWidgetId: "not-a-widget" }).success).toBe(false);
    expect(MissInputSchema.safeParse({ ...ok, reason: "free text" }).success).toBe(false);
    expect(MissInputSchema.safeParse({ widgetGroup: "cited", reason: "no_match" }).success).toBe(false);
  });

  it("keeps the plan's numbers: 5 projects for a cross-project bucket, 90 days of rows, router_none reserved for step 6", () => {
    expect(CROSS_PROJECT_MIN).toBe(5);
    expect(CAPABILITY_MISSES_RETENTION_DAYS).toBe(90);
    expect(MISS_REASONS).toEqual(["no_match", "not_showable", "not_in_class", "router_none"]);
  });
});
