// Founder chat step 3: the 90-day sweep in the shape startSweeper takes. Fake clock, memory store and a counting fake. No database.
import { describe, expect, it, vi } from "vitest";
import { capabilityMissesPrunable } from "../src/capability/prune";
import { createMemoryCapabilityMissStore } from "../src/capability/store-memory";
import { sweepExpired } from "../src/privacy/retention";

const NOW = new Date(Date.UTC(2026, 10, 25, 12));
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
const M = { widgetGroup: "cited", closestWidgetId: "citations", reason: "no_match" } as const;

describe("capabilityMissesPrunable", () => {
  it("drops rows older than 90 days and keeps the 90-day window, naming app.capability_misses", async () => {
    const s = createMemoryCapabilityMissStore();
    await s.record("p1", M, daysAgo(91));
    await s.record("p1", M, daysAgo(90));
    await s.record("p1", M, daysAgo(1));
    const r = await capabilityMissesPrunable(s, () => NOW).prune();
    expect(r).toEqual([{ domain: "app", table: "capability_misses", deleted: 1, done: true }]);
    expect((await s.forProject("p1", { from: "2026-01-01", to: "2026-12-31" })).map((x) => x.day)).toEqual([daysAgo(90).toISOString().slice(0, 10), daysAgo(1).toISOString().slice(0, 10)]);
  });

  it("cuts at now minus 90 days on the fake clock", async () => {
    const pruneBefore = vi.fn(async () => 0);
    await capabilityMissesPrunable({ pruneBefore }, () => NOW).prune();
    expect(pruneBefore).toHaveBeenCalledWith({ before: daysAgo(90), limit: 5000 });
  });

  it("deletes in batches and stops at maxRows, not done", async () => {
    let left = 25;
    const pruneBefore = vi.fn(async ({ limit }: { limit: number }) => { const n = Math.min(limit, left); left -= n; return n; });
    const r = await capabilityMissesPrunable({ pruneBefore }, () => NOW, 90, 10).prune({ maxRows: 15 });
    expect(r).toEqual([{ domain: "app", table: "capability_misses", deleted: 15, done: false }]);
    expect(pruneBefore.mock.calls.map((c) => c[0].limit)).toEqual([10, 5]);
  });

  it("runs through sweepExpired with counts only", async () => {
    const s = createMemoryCapabilityMissStore();
    await s.record("p1", M, daysAgo(200));
    expect(await sweepExpired(capabilityMissesPrunable(s, () => NOW))).toEqual([{ table: "app.capability_misses", deleted: 1, done: true }]);
  });
});
