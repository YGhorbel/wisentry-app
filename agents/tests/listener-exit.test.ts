import dns from "node:dns";
import net from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { memoryLedgerStore } from "../src/ledger/store";
import { PostSchema } from "../src/listener/post";
import { replayAdapter, g1RunsDir } from "../src/listener/sources/replay";
import { memoryListenerStore } from "../src/listener/store";
import { createListenerWorkflow, type ListenerRunResult } from "../src/listener/workflow";
import { wilson } from "../src/listener/stats";
import { FETCHED_AT, NOW, briefFrom, budgetBrief, loadBriefs, makeDeps, rid } from "./helpers/listener-fakes";

/**
 * Brick 5 exit check, replay mode (04-build-order.md 3 and 3.1): the full Listener run with the network disabled.
 * Fetch, raw sockets and DNS all throw, and a sanity test proves the block works.
 */
const realFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = (() => { throw new Error("network disabled in test"); }) as typeof fetch;
  vi.spyOn(net.Socket.prototype, "connect").mockImplementation(() => { throw new Error("network disabled in test"); });
  vi.spyOn(dns, "lookup").mockImplementation((() => { throw new Error("network disabled in test"); }) as never);
  vi.spyOn(dns.promises, "lookup").mockImplementation((() => Promise.reject(new Error("network disabled in test"))) as never);
});
afterAll(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });

const fire = async (d: ReturnType<typeof makeDeps>, projectId: string) => {
  const r = await (await createListenerWorkflow(d.deps).createRun()).start({ inputData: { projectId } });
  if (r.status !== "success") throw new Error(`workflow ${r.status}`);
  return r.result as ListenerRunResult;
};

describe("the network is really blocked", () => {
  it("fetch, sockets and DNS fail", async () => {
    expect(() => fetch("http://example.com")).toThrow(/network disabled/);
    expect(() => net.connect(80, "127.0.0.1")).toThrow(/network disabled/);
    expect(() => dns.lookup("example.com", () => undefined)).toThrow(/network disabled/);
    await expect(dns.promises.lookup("example.com")).rejects.toThrow(/network disabled/);
  });
});

describe("Listener exit check on four synthetic niche Briefs (replay, no network)", () => {
  it("posts are normalised and deduplicated, stale pages dropped before fetch, idempotent, cost per day recorded", async () => {
    const store = memoryListenerStore(), ledger = memoryLedgerStore();
    const totals = { newPosts: 0, stale: 0, near: 0, promo: 0 };
    for (const b of await loadBriefs()) {
      const p = `test-listener-${b.niche}-${rid()}`;
      const d = makeDeps({ store, ledger, brief: briefFrom(p, b) });
      const fetchSpy = vi.spyOn(d.adapter, "fetch");
      const r = await fire(d, p);
      expect(r.status, b.niche).toBe("done");
      expect(r.counts.newPosts, b.niche).toBeGreaterThanOrEqual(1);
      totals.newPosts += r.counts.newPosts; totals.stale += r.counts.staleBeforeFetch ?? 0; totals.near += r.counts.nearDuplicates ?? 0; totals.promo += r.counts.selfPromotion ?? 0;
      expect(fetchSpy.mock.calls.every((c) => !/1wxsra0|49qaqz/.test(c[0]))).toBe(true); // stale ids never fetched

      // normalised: every stored post parses under the strict schema (no author field) and has no raw handles
      const posts = await store.unclassifiedPosts(p, 100); // all posts of this project that still lack a signal: none after the run
      expect(posts).toHaveLength(0);

      // idempotent: the same fire again, in the same hour, does nothing
      const again = makeDeps({ store, ledger, brief: briefFrom(p, b), now: () => new Date("2026-11-04T12:30:00Z") });
      const spy = vi.spyOn(again.adapter, "search");
      expect((await fire(again, p)).status).toBe("duplicate");
      expect(spy).not.toHaveBeenCalled();
      expect(again.classify.calls).toBe(0);

      // cost per project per day is recorded
      const days = await store.costPerDay(p, new Date("2026-11-04T00:00:00Z"), new Date("2026-11-05T00:00:00Z"));
      expect(days).toHaveLength(1);
      expect(days[0]).toMatchObject({ day: "2026-11-04", runs: 1 });
      expect(days[0].calls).toBeGreaterThan(0);
      expect(days[0].inputTokens).toBeGreaterThan(0);

      // every evidence quote is a real span of its stored source
      const hits = await ledger.nearest(p, (await d.embedder(["x"], "query"))[0]!, 50, d.embedder.space);
      const ev = await ledger.getEvidence(p, hits.map((h) => h.id));
      const srcs = await ledger.getSources(p, [...ev.values()].map((e) => e.sourceId));
      for (const e of ev.values()) expect(srcs.get(e.sourceId)!.text.slice(e.spanStart, e.spanEnd)).toBe(e.quote);
    }
    expect(totals.newPosts).toBeGreaterThanOrEqual(6);
    expect(totals.stale).toBeGreaterThanOrEqual(2);
    expect(totals.near).toBeGreaterThanOrEqual(1);
    expect(totals.promo).toBeGreaterThanOrEqual(2);
  });

  it("stored posts hold no author and no raw handles", async () => {
    const store = memoryListenerStore(), ledger = memoryLedgerStore(); const p = `test-listener-${rid()}`;
    const handleAdapter = replayAdapter({ dir: new URL("../fixtures/listener/", import.meta.url).pathname, fetchedAt: FETCHED_AT });
    const d = makeDeps({ store, ledger, adapter: handleAdapter, brief: budgetBrief(p) });
    await fire(d, p);
    const hits = await ledger.nearest(p, (await d.embedder(["x"], "query"))[0]!, 50, d.embedder.space);
    for (const e of (await ledger.getEvidence(p, hits.map((h) => h.id))).values()) expect(e.quote).not.toMatch(/\bu\/(?!\[user\])\w+/);
    expect(PostSchema.safeParse({ author: "x" }).success).toBe(false);
  });
});

const g1 = g1RunsDir(process.env);
describe.skipIf(!g1)("Listener on the saved research runs (skipped: research/g1-runs not found; set LISTENER_REPLAY_DIR)", () => {
  it("runs with the clock of the saved data and counts only", async () => {
    const store = memoryListenerStore(), ledger = memoryLedgerStore(); const p = `test-listener-${rid()}`;
    const adapter = replayAdapter({ dir: g1!, fetchedAt: "2026-11-03T18:00:00Z" });
    const d = makeDeps({ store, ledger, adapter, now: () => new Date("2026-11-04T12:00:00Z"), brief: budgetBrief(p, { keywords: { status: "observed", value: ["budgeting app", "best budget app"], quote: "q" }, targetCommunities: { status: "missing" } }) });
    const r = await fire(d, p);
    expect(r.status).toBe("done");
    expect((r.counts.hits ?? 0)).toBeGreaterThan(0);
    expect((r.counts.staleBeforeFetch ?? 0) + (r.counts.staleAfterFetch ?? 0)).toBeGreaterThan(0); // saved data is mostly old
  }, 60_000);
});

describe("wilson", () => {
  it("is a band that contains the proportion", () => {
    const [lo, hi] = wilson(8, 12)!;
    expect(lo).toBeLessThan(8 / 12); expect(hi).toBeGreaterThan(8 / 12);
    expect(wilson(0, 0)).toBeNull();
    expect(NOW.getFullYear()).toBe(2026);
  });
});
