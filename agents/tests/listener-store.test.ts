import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { newPostId, type Post } from "../src/listener/post";
import { memoryListenerStore, type ListenerStore } from "../src/listener/store";
import { pgListenerStore } from "../src/listener/store-pg";

const rid = () => Math.random().toString(36).slice(2, 10);
const T0 = new Date("2026-11-04T06:00:00Z");
const claim = (store: ListenerStore, p: string, key = "k1", now = T0, leaseMs = 60_000) =>
  store.claimRun({ projectId: p, runKey: key, windowFrom: new Date("2026-10-21T06:00:00Z"), windowTo: now, now, leaseMs });
const post = (p: string, ext: string, over: Partial<Post> = {}): Post => ({
  id: newPostId(), projectId: p, source: "replay", externalId: ext, url: `https://www.reddit.com/r/x/comments/${ext}/t`, urlHash: `u-${ext}`, textHash: `t-${ext}`,
  nearHash: "0000000000000000", kind: "pain", title: "Synthetic", language: "en", threadType: "thread", ageBasis: "unknown", firstSeenAt: T0.toISOString(), ...over,
});
const out = { reason: "r", label: "request" as const, intentStrength: "high" as const, fit: true, quote: "q" };
const fin = (over = {}) => ({ status: "done" as const, counts: { newPosts: 2 }, calls: 3, inputTokens: 100, outputTokens: 50, costUsd: null, quote: { x: 1 }, log: [{ rule: "stale", count: 1 }], now: T0, ...over });

function contract(name: string, make: () => Promise<{ store: ListenerStore; a: string; b: string; seedRun?: (store: ListenerStore, p: string) => Promise<void> }>) {
  describe(name, () => {
    it("claimRun returns new, then duplicate for the same key", async () => {
      const { store, a } = await make();
      const first = await claim(store, a);
      expect(first.kind).toBe("new");
      const second = await claim(store, a);
      expect(second).toMatchObject({ kind: "duplicate", runId: (first as { runId: string }).runId, status: "running" });
    });
    it("an expired running lease is resumed, a live one is duplicate, a failed run is resumed", async () => {
      const { store, a } = await make();
      const first = await claim(store, a, "k2", T0, 60_000);
      expect((await claim(store, a, "k2", new Date(T0.getTime() + 30_000))).kind).toBe("duplicate");
      const later = await claim(store, a, "k2", new Date(T0.getTime() + 120_000));
      expect(later).toMatchObject({ kind: "resumed", runId: (first as { runId: string }).runId });
      await store.finishRun((first as { runId: string }).runId, a, 2, fin({ status: "failed" }));
      expect((await claim(store, a, "k2", new Date(T0.getTime() + 121_000))).kind).toBe("resumed");
    });
    it("a finished run is a duplicate and moves the window end", async () => {
      const { store, a } = await make();
      expect(await store.lastFinishedWindowEnd(a)).toBeUndefined();
      const r = await claim(store, a, "k3");
      await store.finishRun((r as { runId: string }).runId, a, 1, fin());
      expect(await claim(store, a, "k3")).toMatchObject({ kind: "duplicate", status: "done" });
      expect((await store.lastFinishedWindowEnd(a))?.toISOString()).toBe(T0.toISOString());
    });
    it("insertPosts returns only new rows and the ignored count", async () => {
      const { store, a } = await make();
      const r1 = await store.insertPosts([post(a, "e1"), post(a, "e2")]);
      expect(r1.inserted).toHaveLength(2);
      const r2 = await store.insertPosts([post(a, "e1"), post(a, "e3")]);
      expect(r2.inserted.map((p) => p.externalId)).toEqual(["e3"]);
      expect(r2.ignored).toBe(1);
    });
    it("findNear matches the same url hash or a near hash, only inside the project", async () => {
      const { store, a, b } = await make();
      await store.insertPosts([post(a, "n1", { urlHash: "same", nearHash: "00000000000000ff" })]);
      expect(await store.findNear(a, "same", "ffffffffffffffff")).toBe(true);
      expect(await store.findNear(a, "other", "00000000000000fe")).toBe(true); // 1 bit apart
      expect(await store.findNear(a, "other", "ffffffffffffffff")).toBe(false);
      expect(await store.findNear(b, "same", "00000000000000ff")).toBe(false);
    });
    it("records jobs once and the classifier cache is per project", async () => {
      const { store, a, b } = await make();
      const r = (await claim(store, a, "k4")) as { runId: string };
      expect(await store.jobDone(a, "j1")).toBe(false);
      const j = { projectId: a, runId: r.runId, jobKey: "j1", queryHash: "q", source: "replay", page: 0, status: "done" as const, newRows: 1, fetched: 1 };
      await store.recordJob(j);
      await store.recordJob(j);
      expect(await store.jobDone(a, "j1")).toBe(true);
      expect(await store.jobDone(b, "j1")).toBe(false);
      await store.putCached(a, "ck", "m", out);
      expect(await store.getCached(a, "ck")).toEqual(out);
      expect(await store.getCached(b, "ck")).toBeUndefined();
    });
    it("saveSignal upserts and getPost is project-scoped", async () => {
      const { store, a, b } = await make();
      const p = post(a, "s1");
      await store.insertPosts([p]);
      const s = { projectId: a, postId: p.id, label: "request" as const, intentStrength: "high" as const, fit: true, reason: "r", model: "m", cacheKey: "c" };
      await store.saveSignal(s);
      await store.saveSignal({ ...s, label: "other" });
      expect((await store.getPost(a, p.id))?.externalId).toBe("s1");
      expect(await store.getPost(b, p.id)).toBeUndefined();
    });
    it("costPerDay groups finished runs by UTC day and ignores other projects", async () => {
      const { store, a, b } = await make();
      for (const [key, day] of [["c1", "2026-11-04T06:00:00Z"], ["c2", "2026-11-04T18:00:00Z"], ["c3", "2026-11-05T06:00:00Z"]] as const) {
        const r = (await claim(store, a, key, new Date(day))) as { runId: string };
        await store.finishRun(r.runId, a, 1, fin());
      }
      const rb = (await claim(store, b, "cb")) as { runId: string };
      await store.finishRun(rb.runId, b, 1, fin());
      const days = await store.costPerDay(a, new Date("2026-11-04T00:00:00Z"), new Date("2026-11-06T00:00:00Z"));
      expect(days.map((d) => [d.day, d.runs, d.calls, d.inputTokens, d.costUsd])).toEqual([["2026-11-04", 2, 6, 200, null], ["2026-11-05", 1, 3, 100, null]]);
    });
    it("knownExternal, jobTotals and unclassifiedPosts", async () => {
      const { store, a, b } = await make();
      const r = (await claim(store, a, "k7")) as { runId: string };
      const p1 = post(a, "u1"), p2 = post(a, "u2", { firstSeenAt: "2026-11-04T07:00:00Z" });
      await store.insertPosts([p1, p2, post(b, "u1")]);
      expect([...(await store.knownExternal(a, "replay", ["u1", "u2", "u3"]))].sort()).toEqual(["u1", "u2"]);
      expect((await store.unclassifiedPosts(a, 10)).map((p) => p.externalId)).toEqual(["u1", "u2"]);
      await store.saveSignal({ projectId: a, postId: p1.id, label: "other", intentStrength: "none", fit: false, reason: "r", model: "m", cacheKey: "c" });
      expect((await store.unclassifiedPosts(a, 10)).map((p) => p.externalId)).toEqual(["u2"]);
      await store.recordJob({ projectId: a, runId: r.runId, jobKey: "ja", queryHash: "q", source: "replay", page: 0, status: "done", newRows: 2, fetched: 3 });
      await store.recordJob({ projectId: a, runId: r.runId, jobKey: "jb", queryHash: "q", source: "replay", page: 1, status: "done", newRows: 1, fetched: 1 });
      expect(await store.jobTotals(a, r.runId)).toEqual({ jobs: 2, newRows: 3, fetched: 4 });
      expect(await store.jobTotals(b, r.runId)).toEqual({ jobs: 0, newRows: 0, fetched: 0 });
    });
    it("a stale attempt cannot finish or renew a run that another attempt took over", async () => {
      const { store, a } = await make();
      const first = (await claim(store, a, "kf", T0, 60_000)) as { runId: string; attempt: number };
      const second = (await claim(store, a, "kf", new Date(T0.getTime() + 120_000), 60_000)) as { runId: string; attempt: number };
      expect([first.attempt, second.attempt]).toEqual([1, 2]);
      expect(await store.renewLease(first.runId, a, 1, new Date(T0.getTime() + 121_000), 60_000)).toBe(false);
      expect(await store.finishRun(first.runId, a, 1, fin({ counts: { stale: 9 } }))).toBe(false);
      expect((await store.getRun(a, first.runId))?.status).toBe("running");
      expect(await store.renewLease(second.runId, a, 2, new Date(T0.getTime() + 121_000), 60_000)).toBe(true);
      expect(await store.finishRun(second.runId, a, 2, fin())).toBe(true);
      expect((await store.getRun(a, first.runId))?.counts).toEqual({ newPosts: 2 });
    });
    it("a failed job is not 'done' and is replaced by its retry; a done job is never overwritten", async () => {
      const { store, a } = await make();
      const r = (await claim(store, a, "kj")) as { runId: string };
      const j = { projectId: a, runId: r.runId, jobKey: "jf", queryHash: "q", source: "replay", page: 0, newRows: 0, fetched: 0 };
      await store.recordJob({ ...j, status: "failed" });
      expect(await store.jobDone(a, "jf")).toBe(false);
      await store.recordJob({ ...j, status: "done", newRows: 2 });
      expect(await store.jobDone(a, "jf")).toBe(true);
      await store.recordJob({ ...j, status: "failed" });
      expect(await store.jobDone(a, "jf")).toBe(true);
      expect((await store.jobTotals(a, r.runId)).newRows).toBe(2);
    });
    it("a post whose classification failed 3 times is no longer offered", async () => {
      const { store, a } = await make();
      const p = post(a, "cf1"), q = post(a, "cf2");
      await store.insertPosts([p, q]);
      for (let i = 0; i < 3; i++) await store.noteClassifyFailure(a, p.id);
      expect((await store.unclassifiedPosts(a, 10)).map((x) => x.externalId)).toEqual(["cf2"]);
    });
    it("signals filters by label and fit and is project-scoped", async () => {
      const { store, a, b } = await make();
      const mk = async (p: string, ext: string, label: "request" | "complaint" | "other", fit: boolean) => {
        const x = post(p, ext);
        await store.insertPosts([x]);
        await store.saveSignal({ projectId: p, postId: x.id, label, intentStrength: "high", fit, reason: "r", model: "m", cacheKey: `c-${ext}` });
        return x.id;
      };
      const r1 = await mk(a, "g1", "request", true), r2 = await mk(a, "g2", "complaint", true), r3 = await mk(a, "g3", "complaint", false), r4 = await mk(a, "g4", "other", true);
      await mk(b, "g1", "complaint", true);
      const ids = async (q: Parameters<ListenerStore["signals"]>[1]) => (await store.signals(a, q)).map((s) => s.postId).sort();
      expect(await ids({ limit: 10 })).toEqual([r1, r2, r3, r4].sort());
      expect(await ids({ limit: 10, labels: ["complaint"] })).toEqual([r2, r3].sort());
      expect(await ids({ limit: 10, labels: ["complaint", "request"], fitOnly: true })).toEqual([r1, r2].sort());
      expect(await ids({ limit: 10, withEvidence: true })).toEqual([]); // none of these carries evidence
      expect(await ids({ limit: 2 })).toHaveLength(2);
      expect((await store.signals(b, { limit: 10 })).every((s) => s.projectId === b)).toBe(true);
    });
    it("a run of another project is invisible", async () => {
      const { store, a, b } = await make();
      const r = (await claim(store, a, "k9")) as { runId: string };
      expect(await store.getRun(b, r.runId)).toBeUndefined();
      await expect(store.finishRun(r.runId, b, 1, fin())).rejects.toThrow();
      expect((await store.getRun(a, r.runId))?.status).toBe("running");
    });
  });
}

contract("memory listener store", async () => ({ store: memoryListenerStore(), a: `test-listener-${rid()}`, b: `test-listener-${rid()}` }));

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
const created: string[] = [];
describe.skipIf(!pool)("postgres listener store (needs DATABASE_URL and the migrated schema)", () => {
  contract("pg", async () => {
    const a = `test-listener-${rid()}`, b = `test-listener-${rid()}`;
    created.push(a, b);
    return { store: pgListenerStore(pool!), a, b };
  });
  afterAll(async () => {
    // Only the throwaway ids this file created; children first.
    for (const t of ["listener_signals", "listener_jobs", "listener_posts", "classifier_cache", "listener_runs"]) await pool!.query(`DELETE FROM app.${t} WHERE project_id = ANY($1)`, [created]);
    await pool!.end();
  });
});
