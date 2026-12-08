import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createLiveSource } from "@/server/dashboard/live";
import { sampleSource } from "@/lib/dashboard/source/sample";
import { CompetitorChangesReply } from "@/server/dashboard/gtm-schema";

const cfg = { baseUrl: "http://agents.local:4111", token: "tok_secret_value_1234567890", timeoutMs: 50 };
const SESSION = { userId: "dev-user", projectId: "dev-project" };
const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
const q = { projectId: "dev-project", range: 30 as const, model: "all" as const };
const live = (fetchFn: typeof fetch) => createLiveSource({ cfg, session: SESSION, fetchFn, now: () => new Date("2026-11-19T12:00:00.000Z") });
const asFetch = (f: (url: string) => Response) => ((async (url: string) => f(url)) as unknown as typeof fetch);

const row = {
  eventId: "evt_abcdefghijklmnopqrst", watchId: "pw_abcdefghijklmnopqrst", entityId: "ent_1", competitor: "Rival",
  page: "https://rival.example.com/pricing", kind: "pricing", day: "2026-11-18",
  summary: 'New text on the pricing page: "Pro is now $29 per month."', changeType: "price",
  draft: { templateKey: "pricing.price", text: "Rival changed its prices. Review before you use it.", status: "draft" },
  sourceUrl: "https://rival.example.com/pricing", evidenceIds: ["ev_abcdefghijklmnopqrst"],
};
const reply = { days: 30, changes: [row] };

describe("live competitor changes (#177 item 3)", () => {
  it("asks the review route with the range as days and maps every field", async () => {
    const calls: string[] = [];
    const r = await live(asFetch((u) => { calls.push(u); return res(200, reply); })).competitorChanges(q);
    expect(calls).toEqual(["http://agents.local:4111/page-watches/changes?days=30"]);
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r).toMatchObject({ mode: "live", isSample: false, asOf: "2026-11-19T12:00:00.000Z" });
    expect(r.data).toEqual(reply);
  });

  it("sends 7 days for the 7-day range and caps 90 at the route's 30", async () => {
    const calls: string[] = [];
    const f = asFetch((u) => { calls.push(u); return res(200, reply); });
    await live(f).competitorChanges({ ...q, range: 7 });
    await live(f).competitorChanges({ ...q, range: 90 });
    expect(calls).toEqual(["http://agents.local:4111/page-watches/changes?days=7", "http://agents.local:4111/page-watches/changes?days=30"]);
  });

  it("is empty with no changes or no route, and reads an unknown kind or change type safely", async () => {
    expect(await live(asFetch(() => res(200, { days: 30, changes: [] }))).competitorChanges(q)).toEqual({ status: "empty", mode: "live", reason: "no_data" });
    expect(await live(asFetch(() => res(404, {}))).competitorChanges(q)).toEqual({ status: "empty", mode: "live", reason: "no_data" });
    expect(await createLiveSource().competitorChanges(q)).toEqual({ status: "empty", mode: "live", reason: "no_data" });
    const r = await live(asFetch(() => res(200, { days: 30, changes: [{ ...row, kind: "careers", changeType: "layout", extra: 1 }] }))).competitorChanges(q);
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r.data.changes[0]).toMatchObject({ kind: "other", changeType: "new_text" });
  });

  it("refuses a reply whose reply is not a draft, or whose links are not web links", async () => {
    for (const bad of [
      { ...row, draft: { ...row.draft, status: "sent" } },
      { ...row, sourceUrl: "javascript:alert(1)" },
      { ...row, page: "ftp://rival.example.com/pricing" },
      { ...row, summary: "x".repeat(400) },
    ]) {
      expect(await live(asFetch(() => res(200, { days: 30, changes: [bad] }))).competitorChanges(q)).toEqual({ status: "error", mode: "live", code: "bad_data" });
    }
    expect(CompetitorChangesReply.safeParse({ days: 30, changes: Array.from({ length: 21 }, () => row) }).success).toBe(false);
  });

  it("maps errors", async () => {
    expect(await live(asFetch(() => res(503, {}))).competitorChanges(q)).toEqual({ status: "error", mode: "live", code: "unavailable" });
    expect(await live(asFetch(() => res(429, {}))).competitorChanges(q)).toEqual({ status: "error", mode: "live", code: "rate_limited" });
    expect(await live(asFetch(() => res(200, { changes: "nope" }))).competitorChanges(q)).toEqual({ status: "error", mode: "live", code: "bad_data" });
  });

  it("writes no log lines, so no URL or page text can leak", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await live(asFetch(() => res(200, reply))).competitorChanges(q);
    await live(asFetch(() => res(200, { nope: 1 }))).competitorChanges(q);
    expect(info).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(err).not.toHaveBeenCalled();
  });
});

describe("sample competitor changes", () => {
  it("is labelled sample, uses example hosts only, and every row has exactly one draft", async () => {
    const r = await sampleSource.competitorChanges(q);
    expect(r).toMatchObject({ status: "ok", mode: "sample", isSample: true });
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r.data.changes.length).toBeGreaterThan(0);
    expect(CompetitorChangesReply.safeParse(r.data).success).toBe(true);
    for (const c of r.data.changes) {
      expect(c.draft.status).toBe("draft");
      expect(c.summary).toContain("[SAMPLE]");
    }
    const hosts = [...JSON.stringify(r).matchAll(/https?:\/\/([^/"]+)/g)].map((m) => m[1]);
    expect(hosts.length).toBeGreaterThan(0);
    for (const h of hosts) expect(h).toMatch(/(^|\.)example\.(com|org|net)$/);
  });

  it("callSection reaches it on any source", async () => {
    const { callSection } = await import("@/server/dashboard/load-core");
    expect(await callSection(sampleSource, "competitorChanges", "sample", { range: 30, model: "all", limit: 50 })).toMatchObject({ status: "ok", isSample: true });
  });
});

afterEach(() => vi.restoreAllMocks());
