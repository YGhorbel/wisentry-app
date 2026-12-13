import { describe, expect, it, vi } from "vitest";
import { emptyBrief } from "../src/brief/schema";
import { memoryLedgerStore } from "../src/ledger/store";
import { memoryListenerStore } from "../src/listener/store";
import { DEFAULT_BUDGET } from "../src/listener/budget";
import { runListener } from "../src/listener/run";
import { BudgetRefused, SourceError, type CallOpts, type SourceAdapter } from "../src/listener/sources/types";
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
    expect(r.counts.newPosts).toBeGreaterThanOrEqual(1); // the other queries still produced posts
    expect(r).toMatchObject({ status: "failed", stopReason: "partial_failures" }); // lost work is never recorded as done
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
  it("the project's crawl cap setting lowers the page budget", async () => {
    const seen: string[] = [];
    const d = makeDeps({ pageCap: async (p) => { seen.push(p); return 3; } });
    const p = pid();
    expect(await run(d, p)).toMatchObject({ status: "cancelled", stopReason: "budget" });
    expect(seen).toEqual([p]);
  });
  it("a crawl cap setting above the env ceiling never raises it", async () => {
    const d = makeDeps({ budget: { ...DEFAULT_BUDGET, maxPages: 3 }, pageCap: async () => 150 });
    expect(await run(d, pid())).toMatchObject({ status: "cancelled", stopReason: "budget" });
  });
  it("no crawl cap setting keeps the env page budget", async () => {
    const d = makeDeps({ pageCap: async () => null });
    expect((await run(d, pid())).status).toBe("done");
  });
  it("a failed crawl cap read starts no run and fetches nothing", async () => {
    const d = makeDeps({ pageCap: async () => { throw new Error("db down"); } }); const spy = vi.spyOn(d.adapter, "search");
    await expect(runListener(d.deps, pid())).rejects.toThrow();
    expect(spy).not.toHaveBeenCalled();
  });
  it("the page budget stops the run mid-way with reason budget", async () => {
    const d = makeDeps({ budget: { maxModelCalls: 200, maxInputTokens: 300_000, maxOutputTokens: 120_000, maxPages: 3, maxPaidCalls: 0, maxEmbedTexts: 300, maxUsd: 0.5 } });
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
    const hits = await d.ledger.nearest(p, (await d.embedder(["x"], "query"))[0]!, 10, d.embedder.space);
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
    const d = makeDeps({ budget: { maxModelCalls: 1, maxInputTokens: 300_000, maxOutputTokens: 120_000, maxPages: 100, maxPaidCalls: 0, maxEmbedTexts: 300, maxUsd: 0.5 } });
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
  it("embeds only this project's rows and is not blocked by another project's backlog", async () => {
    const ledger = memoryLedgerStore(); const other = pid(), mine = pid();
    await run(makeDeps({ ledger, embedder: undefined }), other); // leaves the other project's rows pending
    const d = makeDeps({ ledger });
    const r = await run(d, mine);
    expect(r.counts.embedded).toBe(2);
    expect(r.counts.embedSkippedForeignPending).toBeUndefined();
    expect((await ledger.pendingEmbeddings(100, other)).length).toBeGreaterThan(0); // untouched
    expect((await ledger.pendingEmbeddings(100, mine)).length).toBe(0);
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

describe("review fixes", () => {
  const at = (iso: string) => () => new Date(iso);
  it("a throw while handling one page (hostile content, schema error) is counted and the run still finishes", async () => {
    const ledger = memoryLedgerStore(); const add = ledger.addSource.bind(ledger);
    let n = 0;
    ledger.addSource = async (src) => { if (n++ === 0) throw new RangeError("Invalid string length"); return add(src); }; // e.g. a hostile page that breaks a schema
    const r = await run(makeDeps({ ledger }), pid());
    expect(r.counts.hitFailed).toBe(1);
    expect(r.counts.newPosts).toBeGreaterThanOrEqual(3);
    expect(r).toMatchObject({ status: "failed", stopReason: "partial_failures" });
  });
  it("an unexpected throw in a whole step records the run as failed instead of leaving it running", async () => {
    const d = makeDeps();
    d.deps.briefs = { latest: d.deps.briefs.latest };
    const broken = { ...d.deps.ledger, addSource: async () => { throw new TypeError("boom"); } };
    const p = pid();
    const r = await run(makeDeps({ ledger: broken as never }), p);
    expect(r.status).toBe("failed");
    expect(r.counts.hitFailed).toBeGreaterThan(0);
  });
  it("a failed search job is retried when the same hour fires again", async () => {
    const store = memoryListenerStore(), ledger = memoryLedgerStore(); const p = pid();
    const flaky = replayAdapter({ dir: FIXTURES, fetchedAt: FETCHED_AT, faults: { "search:budget app": new SourceError("transient", 500) } });
    const first = await run(makeDeps({ store, ledger, adapter: flaky }), p);
    expect(first.status).toBe("failed");
    const second = await run(makeDeps({ store, ledger, now: at("2026-11-04T12:20:00Z") }), p); // same hour, fault gone
    expect(second.status).toBe("done");
    expect(second.counts.newPosts).toBe(4);
  });
  it("calls that fail and retries still spend the page budget", async () => {
    const real = replayAdapter({ dir: FIXTURES, fetchedAt: FETCHED_AT });
    const down = { ...real, fetch: async () => { throw new SourceError("transient", 503); } };
    const d = makeDeps({ adapter: down, budget: { maxModelCalls: 10, maxInputTokens: 1e6, maxOutputTokens: 1e6, maxPages: 6, maxPaidCalls: 0, maxEmbedTexts: 10, maxUsd: 0.5 } });
    const r = await run(d, pid());
    expect(r.stopReason).toBe("budget"); // 1 search + failed fetches with their retries reach the cap
  });
  it("a daily run cap stops a noisy trigger", async () => {
    const store = memoryListenerStore(), ledger = memoryLedgerStore(); const p = pid();
    for (let h = 0; h < 3; h++) {
      const r = await runListener(makeDeps({ store, ledger, now: at(`2026-11-04T0${h}:05:00Z`), maxRunsPerDay: 2 }).deps, p);
      expect(r.kind).toBe(h < 2 ? "finished" : "capped");
    }
  });
  it("an attempt that lost its lease writes nothing", async () => {
    const store = memoryListenerStore(); const p = pid();
    const stale = { ...store, renewLease: async () => false } as typeof store;
    const out = await runListener(makeDeps({ store: stale, ledger: memoryLedgerStore() }).deps, p);
    expect(out.kind).toBe("lost");
  });
  it("a one-character quote is not evidence", async () => {
    const d = makeDeps({ classify: fakeClassify((t) => ({ kind: "ok", out: { reason: "r", label: "request", intentStrength: "high", fit: true, quote: t.slice(0, 1) }, usage: { inputTokens: 5, outputTokens: 5 } })) });
    const r = await run(d, pid());
    expect(r.counts.evidence ?? 0).toBe(0);
    expect(r.counts.quoteNotInPost).toBeGreaterThan(0);
  });
  it("a classify throw on one post does not lose the others", async () => {
    let n = 0;
    const good = fakeClassify();
    const d = makeDeps({ classify: (async (...a: Parameters<typeof good>) => { if (n++ === 0) throw new Error("model down"); return good(...a); }) as never });
    const p = pid(); const r = await run(d, p);
    expect(r.counts.classifyError).toBe(1);
    expect(r.counts.evidence).toBeGreaterThanOrEqual(1); // the other posts were still classified (post order is random)
    expect(r.status).toBe("failed"); // recorded, and the failed post is offered again
    expect((await d.store.unclassifiedPosts(p, 10)).length).toBe(1);
  });
  it("posts that keep failing stop being offered and do not starve newer posts", async () => {
    const store = memoryListenerStore(), ledger = memoryLedgerStore(); const p = pid();
    let calls = 0;
    const broken = (async () => { calls++; return { kind: "error" } as const; }) as never;
    for (let h = 0; h < 5; h++) await runListener(makeDeps({ store, ledger, classify: broken, now: at(`2026-11-04T1${h}:05:00Z`) }).deps, p);
    expect(calls).toBe(9); // 3 posts x 3 tries, then left alone
    expect(await store.unclassifiedPosts(p, 10)).toHaveLength(0);
  });
});

describe("the monthly money limit (P07)", () => {
  it("a project over its limit ends cancelled with monthly_cap and fetches nothing", async () => {
    const { memorySpendStore } = await import("../src/spend/store");
    const d = makeDeps(); const fetchSpy = vi.spyOn(d.adapter, "fetch");
    d.deps.spend = { store: memorySpendStore(), clock: () => new Date(), caps: { projectUsd: 0, totalUsd: 50 } };
    const r = await run(d, pid());
    expect(r).toMatchObject({ status: "cancelled", stopReason: "monthly_cap" });
    expect(r.counts.monthly_cap).toBe(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("H21: a project over its day cap ends cancelled with day_cap and opens the day cap inbox item", async () => {
    const { memorySpendStore } = await import("../src/spend/store");
    const { memoryInboxStore } = await import("../src/inbox/store");
    const inbox = memoryInboxStore(); const p = pid();
    const d = makeDeps();
    d.deps.spend = { store: memorySpendStore(), clock: () => new Date(), caps: { projectUsd: 5, totalUsd: 50, dayProjectUsd: 0, dayTotalUsd: 10 }, inbox };
    expect(await run(d, p)).toMatchObject({ status: "cancelled", stopReason: "day_cap" });
    expect((await inbox.list(p)).map((i) => [i.gate, i.resume.actions])).toEqual([["day_cap", ["raise_limit", "wait"]]]);
  });
  it("H21: a run stopped mid-way while the day cap binds says day_cap, not monthly_cap", async () => {
    const { memorySpendStore } = await import("../src/spend/store");
    const store = memorySpendStore();
    const broken = { ...store, append: async () => { throw new Error("write failed"); } }; // fail closed: the next quote is refused
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const d = makeDeps();
    d.deps.spend = { store: broken, clock: () => new Date(), caps: { projectUsd: 5, totalUsd: 50, dayProjectUsd: 1, dayTotalUsd: 10 } };
    expect(await run(d, pid())).toMatchObject({ status: "cancelled", stopReason: "day_cap" });
    warn.mockRestore();
  });
  // #192 Q5: a paid replay adapter that quotes like the Linkup adapter (search_standard, then fetch_standard) and refuses like it.
  const linkupLike = (): SourceAdapter => {
    const r = replayAdapter({ dir: FIXTURES, fetchedAt: FETCHED_AT });
    const paid = (usd: number, op: string, o: CallOpts) => { if (!o.pay?.(usd, op)) throw new BudgetRefused(); };
    return { ...r, paid: true, search: async (q, page, o) => { paid(0.005, "search_standard", o); return r.search(q, page, o); }, fetch: async (u, o) => { paid(0.001, "fetch_standard", o); return r.fetch(u, o); } };
  };
  it("#192 Q5: a project at its Linkup day cap ends cancelled with linkup_day_cap and opens a wait-only Linkup item", async () => {
    const { memorySpendStore } = await import("../src/spend/store");
    const { memoryInboxStore } = await import("../src/inbox/store");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = memorySpendStore(); const inbox = memoryInboxStore(); const p = pid();
    await store.append({ projectId: p, runKind: "enrich", runId: "old", kind: "paid", vendor: "linkup", inputTokens: 0, outputTokens: 0, usd: 1, at: new Date() });
    const d = makeDeps({ adapter: linkupLike() }); const fetchSpy = vi.spyOn(d.adapter, "fetch");
    d.deps.spend = { store, clock: () => new Date(), caps: { projectUsd: 5, totalUsd: 50 }, linkupCaps: { dayProjectUsd: 1, dayTotalUsd: 10 }, inbox };
    expect(await run(d, p)).toMatchObject({ status: "cancelled", stopReason: "linkup_day_cap" });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((await inbox.list(p)).map((i) => [i.gate, i.runId.startsWith("cap-linkup-day-"), i.resume.actions])).toEqual([["day_cap", true, ["wait"]]]);
    warn.mockRestore();
  });
  it("#192 Q5: a paid listener run tags its Linkup dollars", async () => {
    const { memorySpendStore } = await import("../src/spend/store");
    const store = memorySpendStore(); const p = pid();
    const d = makeDeps({ adapter: linkupLike() });
    d.deps.spend = { store, clock: () => new Date(), caps: { projectUsd: 5, totalUsd: 50 }, linkupCaps: { dayProjectUsd: 1, dayTotalUsd: 10 } };
    expect((await run(d, p)).status).toBe("done");
    const paid = (await store.events(p)).filter((e) => e.kind === "paid");
    expect(paid.length).toBeGreaterThan(0);
    expect(paid.every((e) => e.vendor === "linkup")).toBe(true);
  });
  it("a run inside the limit finishes as before and releases its hold", async () => {
    const { memorySpendStore } = await import("../src/spend/store");
    const store = memorySpendStore();
    const d = makeDeps();
    d.deps.spend = { store, clock: () => new Date(), caps: { projectUsd: 5, totalUsd: 50 } };
    const p = pid();
    expect((await run(d, p)).status).toBe("done");
    const { openProjectBudget } = await import("../src/spend/project-budget");
    expect((await openProjectBudget(d.deps.spend, { projectId: p, runKind: "x", runId: "again", holdUsd: 1 })).ok).toBe(true);
  });
});
