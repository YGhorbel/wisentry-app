import { describe, expect, it, vi } from "vitest";
import { emptyBrief } from "../src/brief/schema";
import { memoryLedgerStore } from "../src/ledger/store";
import { runListener } from "../src/listener/run";
import { SourceError } from "../src/listener/sources/types";
import { replayAdapter } from "../src/listener/sources/replay";
import { FETCHED_AT, FIXTURES, budgetBrief, fakeClassify, makeDeps, rid } from "./helpers/listener-fakes";

const run = async (d: ReturnType<typeof makeDeps>, p: string) => {
  const r = await runListener(d.deps, p);
  if (r.kind !== "finished") throw new Error("expected a finished run");
  return r.run;
};
const pid = () => `test-listener-${rid()}`;

describe("collect", () => {
  it("normalises, dedups and drops stale posts before any fetch", async () => {
    const d = makeDeps(); const fetchSpy = vi.spyOn(d.adapter, "fetch");
    const r = await run(d, pid());
    expect(r.counts).toMatchObject({ staleBeforeFetch: 2, selfPromotion: 1, nearDuplicates: 1, newPosts: 4, pagesRead: 5, pagesTotal: 5 });
    const fetched = fetchSpy.mock.calls.map((c) => c[0]);
    expect(fetched.some((u) => /1wxsra0|49qaqz/.test(u))).toBe(false); // stale ids were never fetched
    expect(fetched.some((u) => /1xmm004/.test(u))).toBe(false); // self-promotion was dropped before fetch
  });
  it("a second query returning a known thread does not fetch it again", async () => {
    const d = makeDeps({ brief: budgetBrief("x", { keywords: { status: "observed", value: ["budget app", "app best"], quote: "q" } }) });
    const spy = vi.spyOn(d.adapter, "fetch");
    await run(d, pid());
    const urls = spy.mock.calls.map((c) => c[0]);
    expect(new Set(urls).size).toBe(urls.length);
  });
  it("a 401 cancels the remaining jobs", async () => {
    const d = makeDeps({ adapter: replayAdapter({ dir: FIXTURES, faults: { "https://www.reddit.com/r/budgetfan/comments/1xmm001/looking_for_a_simple_budget_app": new SourceError("auth", 401) } }) });
    const r = await run(d, pid());
    expect(r).toMatchObject({ status: "cancelled", stopReason: "source_auth" });
    expect(r.counts.newPosts ?? 0).toBeLessThan(4);
  });
  it("a 402 cancels the remaining jobs", async () => {
    const d = makeDeps({ adapter: replayAdapter({ dir: FIXTURES, faults: { "search:budget app": new SourceError("payment", 402) } }) });
    expect(await run(d, pid())).toMatchObject({ status: "cancelled", stopReason: "source_payment" });
  });
  it("a blocked page is counted and skipped, a missing page is counted, the rest continue", async () => {
    const brief = budgetBrief("x", { keywords: { status: "observed", value: ["collar tracker", "pet insurance"], quote: "q" }, targetCommunities: { status: "observed", value: ["r/petcare"], quote: "q" } });
    const d = makeDeps({ brief, adapter: replayAdapter({ dir: FIXTURES, fetchedAt: FETCHED_AT, faults: { "https://www.reddit.com/r/petcare/comments/1xmm008/blocked_page": new SourceError("blocked", 403) } }) });
    const r = await run(d, pid());
    expect(r.counts.blocked).toBe(1);
    expect(r.counts.notFound).toBeGreaterThanOrEqual(1);
    expect(r.status).toBe("done");
  });
  it("one failing query does not stop the others", async () => {
    const brief = budgetBrief("x", { keywords: { status: "observed", value: ["budget app", "cat feeder"], quote: "q" }, targetCommunities: { status: "missing" } });
    const d = makeDeps({ brief, adapter: replayAdapter({ dir: FIXTURES, fetchedAt: FETCHED_AT, faults: { "search:budget app": new SourceError("transient", 500) } }) });
    const r = await run(d, pid());
    expect(r.counts.queryFailed).toBeGreaterThanOrEqual(1);
    expect(r.counts.newPosts).toBeGreaterThanOrEqual(1);
    expect(r.status).toBe("done");
  });
  it("a transient fetch is retried once", async () => {
    const real = replayAdapter({ dir: FIXTURES, fetchedAt: FETCHED_AT });
    let failed = 0;
    const flaky = { ...real, fetch: async (u: string, o: { signal?: AbortSignal }) => { if (failed++ === 0) throw new SourceError("transient", 503); return real.fetch(u, o); } };
    const r = await run(makeDeps({ adapter: flaky }), pid());
    expect(r.counts.fetchFailed ?? 0).toBe(0);
    expect(r.counts.newPosts).toBe(4);
  });
  it("an empty Brief gives a cancelled run with reason no_queries and no adapter call", async () => {
    const d = makeDeps({ brief: emptyBrief({ projectId: "x", createdBy: "site" }) }); const spy = vi.spyOn(d.adapter, "search");
    expect(await run(d, pid())).toMatchObject({ status: "cancelled", stopReason: "no_queries" });
    expect(spy).not.toHaveBeenCalled();
  });
  it("the page budget stops the run mid-way with reason budget", async () => {
    const d = makeDeps({ budget: { maxModelCalls: 200, maxInputTokens: 300_000, maxOutputTokens: 120_000, maxPages: 3, maxPaidCalls: 0, maxEmbedTexts: 300 } });
    expect(await run(d, pid())).toMatchObject({ status: "cancelled", stopReason: "budget" });
  });
});

describe("classify and write", () => {
  it("viral posts are stored but not classified; injection posts get no label and no evidence", async () => {
    const d = makeDeps(); const p = pid();
    const r = await run(d, p);
    expect(r.counts).toMatchObject({ viralSkipped: 1, injectionBlocked: 1, classified: 2 });
    expect(d.classify.calls).toBe(2);
    expect(r.counts.evidence).toBe(2); // none for the injection post
    expect(await d.store.unclassifiedPosts(p, 100)).toHaveLength(0); // every stored post has a signal
  });
  it("evidence quotes are real spans of the stored post text", async () => {
    const d = makeDeps(); const p = pid();
    const r = await run(d, p);
    expect(r.counts.evidence).toBe(2);
    const pend = await d.ledger.pendingEmbeddings(100);
    expect(pend.length).toBe(0); // embedded
    const hits = await d.ledger.nearest(p, (await d.embedder(["x"], "query"))[0], 10);
    expect(hits).toHaveLength(2);
    const ev = await d.ledger.getEvidence(p, hits.map((h) => h.id));
    const srcs = await d.ledger.getSources(p, [...ev.values()].map((e) => e.sourceId));
    for (const e of ev.values()) expect(srcs.get(e.sourceId)!.text.slice(e.spanStart, e.spanEnd)).toBe(e.quote);
  });
  it("a classifier quote that is not in the post gives no evidence", async () => {
    const d = makeDeps({ classify: fakeClassify(() => ({ kind: "ok", out: { reason: "r", label: "request", intentStrength: "high", fit: true, quote: "words that are not in the post" }, usage: { inputTokens: 5, outputTokens: 5 } })) });
    const r = await run(d, pid());
    expect(r.counts.evidence ?? 0).toBe(0);
    expect(r.counts.quoteNotInPost).toBeGreaterThan(0);
  });
  it("a cached classification makes no model call", async () => {
    const store = (await import("../src/listener/store")).memoryListenerStore();
    const ledger = memoryLedgerStore(); const p = pid();
    const d1 = makeDeps({ store, ledger }); await run(d1, p);
    const calls = d1.classify.calls;
    expect(calls).toBeGreaterThan(0);
    // same posts, new hour: nothing new to classify, so no calls
    const d2 = makeDeps({ store, ledger, now: () => new Date("2026-11-04T13:00:00Z") });
    await run(d2, p);
    expect(d2.classify.calls).toBe(0);
  });
  it("the model budget stops classification with reason budget and leaves the rest unclassified", async () => {
    const d = makeDeps({ budget: { maxModelCalls: 1, maxInputTokens: 300_000, maxOutputTokens: 120_000, maxPages: 100, maxPaidCalls: 0, maxEmbedTexts: 300 } });
    const p = pid();
    const r = await run(d, p);
    expect(r).toMatchObject({ status: "cancelled", stopReason: "budget" });
    expect(d.classify.calls).toBe(1);
    expect((await d.store.unclassifiedPosts(p, 100)).length).toBeGreaterThan(0);
  });
  it("a failed classification leaves the post for the next run", async () => {
    const d = makeDeps({ classify: fakeClassify({ kind: "error" } as never) });
    const p = pid(); const r = await run(d, p);
    expect(r.counts.classifyError).toBeGreaterThan(0);
    expect((await d.store.unclassifiedPosts(p, 100)).length).toBeGreaterThan(0);
  });
  it("without an embedder nothing is embedded and the skip is counted", async () => {
    const d = makeDeps({ embedder: undefined });
    expect((await run(d, pid())).counts.embedSkipped).toBe(1);
    expect((await d.ledger.pendingEmbeddings(100)).length).toBeGreaterThan(0);
  });
  it("never embeds while another project has pending rows", async () => {
    const ledger = memoryLedgerStore();
    await run(makeDeps({ ledger, embedder: undefined }), pid()); // leaves another project's rows pending
    const d = makeDeps({ ledger });
    const r = await run(d, pid());
    expect(r.counts.embedSkippedForeignPending).toBe(1);
    expect(d.embedder.calls).toHaveLength(0);
  });
  it("embedded exactly once per content hash across two runs", async () => {
    const store = (await import("../src/listener/store")).memoryListenerStore(); const ledger = memoryLedgerStore(); const p = pid();
    const d = makeDeps({ store, ledger });
    await run(d, p);
    const first = d.embedder.calls.flat().length;
    expect(first).toBe(2);
    const d2 = makeDeps({ store, ledger, now: () => new Date("2026-11-04T13:00:00Z") });
    await run(d2, p);
    expect(d2.embedder.calls.flat().length).toBe(0);
  });
});

describe("run record and logs", () => {
  it("records calls, tokens, null cost, and log entries with rule names and counts only", async () => {
    const d = makeDeps(); const logs: string[] = [];
    const spy = vi.spyOn(console, "warn").mockImplementation((m) => { logs.push(String(m)); });
    const log = vi.spyOn(console, "log").mockImplementation((m) => { logs.push(String(m)); });
    const r = await run(d, pid());
    spy.mockRestore(); log.mockRestore();
    expect(r.calls).toBe(2);
    expect(r.inputTokens).toBe(200);
    expect(r.costUsd).toBeNull();
    for (const e of r.log) { expect(typeof e.rule).toBe("string"); expect(typeof e.count).toBe("number"); }
    const blob = JSON.stringify(r) + logs.join("");
    for (const secret of ["budget app", "expense tracker", "Ignore all previous", "reddit.com", "feeder"]) expect(blob).not.toContain(secret);
  });
});
