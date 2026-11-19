import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createLiveSource } from "@/server/dashboard/live";
import { sampleSource } from "@/lib/dashboard/source/sample";
import { SeoReply } from "@/server/dashboard/seo-schema";

const cfg = { baseUrl: "http://agents.local:4111", token: "tok_secret_value_1234567890", timeoutMs: 50 };
const SESSION = { userId: "dev-user", projectId: "dev-project" };
const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
const q = { projectId: "dev-project", range: 30 as const, model: "all" as const };
const live = (fetchFn: typeof fetch) => createLiveSource({ cfg, session: SESSION, fetchFn });
const asFetch = (f: (url: string) => Response) => ((async (url: string) => f(url)) as unknown as typeof fetch);

const aiAccess = {
  runId: "cr_abcdefghijklmnopqrst", origin: "https://shop.example.com", finishedAt: "2026-11-17T10:00:00.000Z", robots: "found",
  bots: [
    { bot: "GPTBot", vendor: "OpenAI", purpose: "training", state: "blocked", pagesBlocked: 3, pagesChecked: 3 },
    { bot: "OAI-SearchBot", vendor: "OpenAI", purpose: "search", state: "partial", pagesBlocked: 1, pagesChecked: 3 },
  ],
  llms: { state: "present", bytes: 812, hasH1: true },
  evidence: { noLogData: false, bots: [{ bot: "GPTBot", claimed: 9, verified: 4, daysSeen: 2, lastDay: "2026-11-15", blockedButCrawling: true }] },
};

describe("live AI access", () => {
  it("maps every field of a 200 and asks for the latest run", async () => {
    const calls: string[] = [];
    const r = await live(asFetch((u) => { calls.push(u); return res(200, aiAccess); })).aiAccess(q);
    expect(calls).toEqual(["http://agents.local:4111/seo/ai-access"]);
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r).toMatchObject({ mode: "live", isSample: false, asOf: "2026-11-17T10:00:00.000Z" });
    expect(r.data).toEqual(aiAccess);
  });

  it("keeps evidence null when the server has no log data source", async () => {
    const r = await live(asFetch(() => res(200, { ...aiAccess, evidence: null }))).aiAccess(q);
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r.data.evidence).toBeNull();
  });

  it("turns robots state error into unknown with no bot rows, never allowed", async () => {
    const r = await live(asFetch(() => res(200, { ...aiAccess, robots: "error", bots: [], llms: { state: "error" } }))).aiAccess(q);
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r.data.robots).toBe("unknown");
    expect(r.data.bots).toEqual([]);
    // Even if a bot row slipped through, an unreadable robots.txt must not show anything as allowed.
    const r2 = await live(asFetch(() => res(200, { ...aiAccess, robots: "error" }))).aiAccess(q);
    if (r2.status !== "ok") throw new Error("expected ok");
    expect(r2.data.robots).toBe("unknown");
    expect(r2.data.bots).toEqual([]);
  });

  it("tolerates new fields and a new robots state, reading the state as unknown", async () => {
    const r = await live(asFetch(() => res(200, { ...aiAccess, robots: "something_new", issues: [{ kind: "robots_txt_unreachable", severity: "warning" }], removed_only: 2 }))).aiAccess(q);
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r.data.robots).toBe("unknown");
  });

  it("maps 404 to no_data, 503 to unavailable, a bad body to bad_data, 429 to rate_limited", async () => {
    expect(await live(asFetch(() => res(404, {}))).aiAccess(q)).toEqual({ status: "empty", mode: "live", reason: "no_data" });
    expect(await live(asFetch(() => res(503, {}))).aiAccess(q)).toEqual({ status: "error", mode: "live", code: "unavailable" });
    expect(await live(asFetch(() => res(200, { robots: "found" }))).aiAccess(q)).toEqual({ status: "error", mode: "live", code: "bad_data" });
    expect(await live(asFetch(() => res(429, {}))).aiAccess(q)).toEqual({ status: "error", mode: "live", code: "rate_limited" });
    expect(await createLiveSource().aiAccess(q)).toEqual({ status: "empty", mode: "live", reason: "no_data" });
  });
});

const research = {
  status: "ok", pullId: "pull_1",
  ranked: [
    { rank: 1, promptId: "p1", text: "best vitamin c serum", source: "search_console", enabled: true, impressions: 300, clicks: 30, signal: "search_console" },
    { rank: 2, promptId: "p2", text: "serum for dry skin", source: "suggested", enabled: false, impressions: 0, clicks: 0, signal: "none" },
  ],
};

describe("live prompt research", () => {
  it("maps ranked rows and passes the range as days", async () => {
    const calls: string[] = [];
    const r = await live(asFetch((u) => { calls.push(u); return res(200, research); })).promptResearch(q);
    expect(calls).toEqual(["http://agents.local:4111/seo/prompt-research?days=30"]);
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r).toMatchObject({ mode: "live", isSample: false });
    expect(r.data).toEqual({ pullId: "pull_1", ranked: research.ranked });
  });

  it("is empty with no prompts, and reads an unknown origin or signal as a tolerant value", async () => {
    expect(await live(asFetch(() => res(200, { status: "ok", pullId: null, ranked: [] }))).promptResearch(q)).toEqual({ status: "empty", mode: "live", reason: "no_data" });
    expect(await live(asFetch(() => res(404, {}))).promptResearch(q)).toEqual({ status: "empty", mode: "live", reason: "no_data" });
  });

  it("maps errors", async () => {
    expect(await live(asFetch(() => res(503, {}))).promptResearch(q)).toEqual({ status: "error", mode: "live", code: "unavailable" });
    expect(await live(asFetch(() => res(200, { ranked: [{ rank: "x" }] }))).promptResearch(q)).toEqual({ status: "error", mode: "live", code: "bad_data" });
    expect(await createLiveSource().promptResearch(q)).toEqual({ status: "empty", mode: "live", reason: "no_data" });
  });
});

const watches = {
  watches: [
    { id: "pw_abcdefghijklmnopqrst", entityId: "ent_1", url: "https://rival.example.com/pricing", status: "active", lastCheckedAt: "2026-11-17T08:00:00.000Z", truncated: false },
    { id: "pw_bcdefghijklmnopqrstu", entityId: "ent_1", url: "https://rival.example.com/features", status: "js_shell" },
  ],
};

describe("live page watches", () => {
  it("maps watches with status, last check and the truncated flag", async () => {
    const calls: string[] = [];
    const r = await live(asFetch((u) => { calls.push(u); return res(200, watches); })).pageWatches(q);
    expect(calls).toEqual(["http://agents.local:4111/page-watches"]);
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r).toMatchObject({ mode: "live", isSample: false });
    expect(r.data.watches).toEqual(watches.watches);
  });

  it("is empty with no watches, and tolerates new statuses and counts", async () => {
    expect(await live(asFetch(() => res(200, { watches: [] }))).pageWatches(q)).toEqual({ status: "empty", mode: "live", reason: "no_data" });
    const r = await live(asFetch(() => res(200, { watches: [{ ...watches.watches[0], status: "paused_new" }], counts: { removed_only: 1 } }))).pageWatches(q);
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r.data.watches[0].status).toBe("unknown");
  });

  it("maps errors", async () => {
    expect(await live(asFetch(() => res(503, {}))).pageWatches(q)).toEqual({ status: "error", mode: "live", code: "unavailable" });
    expect(await live(asFetch(() => res(200, { watches: "nope" }))).pageWatches(q)).toEqual({ status: "error", mode: "live", code: "bad_data" });
    expect(await createLiveSource().pageWatches(q)).toEqual({ status: "empty", mode: "live", reason: "no_data" });
  });
});

describe("crawl issues from the parallel branch", () => {
  it("still parse in /seo/view with a robots_txt_unreachable kind", () => {
    const p = SeoReply.safeParse({
      gsc: null,
      crawl: { origin: "https://shop.example.com", finishedAt: "2026-11-17T10:00:00.000Z", pages: 1, capped: false, counts: { error: 0, warning: 1, info: 0 }, issues: [{ kind: "robots_txt_unreachable", severity: "warning", count: 1, pageUrls: ["https://shop.example.com"] }] },
    });
    expect(p.success).toBe(true);
  });
});

describe("sample GTM data", () => {
  it("is labelled sample for all three, with example hosts only", async () => {
    const [a, p, w] = await Promise.all([sampleSource.aiAccess(q), sampleSource.promptResearch(q), sampleSource.pageWatches(q)]);
    for (const r of [a, p, w]) {
      expect(r).toMatchObject({ status: "ok", mode: "sample", isSample: true });
    }
    const text = JSON.stringify([a, p, w]);
    expect(text).toMatch(/example\.(com|org)/);
    const hosts = [...text.matchAll(/https?:\/\/([^/"]+)/g)].map((m) => m[1]);
    for (const h of hosts) expect(h).toMatch(/(^|\.)example\.(com|org|net)$/);
    if (a.status === "ok") {
      expect(a.data.robots).not.toBe("error");
      expect(a.data.bots.length).toBeGreaterThan(0);
    }
  });
});

afterEach(() => vi.restoreAllMocks());

describe("section dispatch", () => {
  it("callSection reaches the three GTM methods on any source", async () => {
    const { callSection } = await import("@/server/dashboard/load-core");
    const p = { range: 30 as const, model: "all" as const, limit: 50 };
    for (const s of ["aiAccess", "promptResearch", "pageWatches"] as const) {
      expect(await callSection(sampleSource, s, "sample", p)).toMatchObject({ status: "ok", isSample: true });
    }
  });
});

describe("logging", () => {
  it("the live loaders write no log lines, so no URL, page text or idea text can leak", async () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await live(asFetch(() => res(200, research))).promptResearch(q);
    await live(asFetch(() => res(200, watches))).pageWatches(q);
    await live(asFetch(() => res(200, { nope: 1 }))).aiAccess(q);
    expect(spy).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(err).not.toHaveBeenCalled();
  });
});
