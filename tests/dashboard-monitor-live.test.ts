import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createLiveSource } from "@/server/dashboard/live";
import { sampleSource } from "@/lib/dashboard/source/sample";

const cfg = { baseUrl: "http://agents.local:4111", token: "tok_secret_value_1234567890", timeoutMs: 50 };
const SESSION = { userId: "dev-user", projectId: "dev-project" };
const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
const q = { projectId: "dev-project", range: 30 as const, model: "all" as const };
const NOW = new Date("2026-11-19T08:00:00.000Z");
const live = (fetchFn: typeof fetch) => createLiveSource({ cfg, session: SESSION, fetchFn, now: () => NOW });
const asFetch = (f: (url: string) => Response) => ((async (url: string) => f(url)) as unknown as typeof fetch);

const alert = {
  id: "mal_1", rule: "competitor_event", subjectKind: "event", subjectId: "evt_1", day: "2026-11-18",
  before: {}, after: { kind: "page_change", entity: "Halo" }, evidenceIds: ["ev_abcdefghijklmnopqrst"], status: "routed", createdAt: "2026-11-18T06:10:00.000Z",
};
const mention = {
  id: "pst_abcdefghijklmnopqrst", source: "linkup:forum", kind: "mention", title: "Anyone tried a fragrance free serum?", url: "https://forum.example/t/123",
  community: "forum.example", postedAt: "2026-11-17T10:00:00.000Z", firstSeenAt: "2026-11-18T06:00:00.000Z", label: "question", intentStrength: "medium",
};

describe("live monitor alerts", () => {
  it("reads /monitor/alerts and keeps every alert, dated by the newest one, with today's day for the weekly window", async () => {
    const calls: string[] = [];
    const r = await live(asFetch((u) => { calls.push(u); return res(200, { alerts: [alert, { ...alert, id: "mal_0", createdAt: "2026-11-10T06:00:00.000Z" }] }); })).monitorAlerts(q);
    expect(calls).toEqual(["http://agents.local:4111/monitor/alerts?limit=50"]);
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r).toMatchObject({ mode: "live", isSample: false, asOf: "2026-11-18T06:10:00.000Z" });
    expect(r.data.today).toBe("2026-11-19");
    expect(r.data.alerts.map((a) => a.id)).toEqual(["mal_1", "mal_0"]);
  });
  it("no monitor (404) or no alerts is 'no data', never sample alerts", async () => {
    expect(await live(asFetch(() => res(404, { error: "Not found" }))).monitorAlerts(q)).toEqual({ status: "empty", mode: "live", reason: "no_data" });
    expect(await live(asFetch(() => res(200, { alerts: [] }))).monitorAlerts(q)).toEqual({ status: "empty", mode: "live", reason: "no_data" });
    expect(await createLiveSource().monitorAlerts(q)).toEqual({ status: "empty", mode: "live", reason: "no_data" });
  });
  it("an outage or a bad shape is an error", async () => {
    expect(await live(asFetch(() => res(503, {}))).monitorAlerts(q)).toEqual({ status: "error", mode: "live", code: "unavailable" });
    expect(await live(asFetch(() => res(200, { alerts: [{ id: 1 }] }))).monitorAlerts(q)).toEqual({ status: "error", mode: "live", code: "bad_data" });
  });
});

describe("live Listener mentions", () => {
  it("reads /monitor/mentions: a Linkup result from one Listener run comes through as is", async () => {
    const calls: string[] = [];
    const r = await live(asFetch((u) => { calls.push(u); return res(200, { mentions: [mention] }); })).listenerMentions(q);
    expect(calls).toEqual(["http://agents.local:4111/monitor/mentions?limit=20"]);
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r).toMatchObject({ mode: "live", isSample: false, asOf: "2026-11-18T06:00:00.000Z" });
    expect(r.data.mentions).toEqual([mention]);
  });
  it("drops a post whose link is not http(s), so the board never renders a script link", async () => {
    const r = await live(asFetch(() => res(200, { mentions: [{ ...mention, id: "pst_x", url: "javascript:alert(1)" }, mention] }))).listenerMentions(q);
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r.data.mentions.map((m) => m.id)).toEqual([mention.id]);
  });
  it("no posts, no route or no connection is 'no data'; an outage is an error", async () => {
    const empty = { status: "empty", mode: "live", reason: "no_data" };
    expect(await live(asFetch(() => res(200, { mentions: [] }))).listenerMentions(q)).toEqual(empty);
    expect(await live(asFetch(() => res(404, {}))).listenerMentions(q)).toEqual(empty);
    expect(await live(asFetch(() => res(200, { mentions: [{ ...mention, url: "ftp://x" }] }))).listenerMentions(q)).toEqual(empty);
    expect(await createLiveSource().listenerMentions(q)).toEqual(empty);
    expect(await live(asFetch(() => res(429, {}))).listenerMentions(q)).toEqual({ status: "error", mode: "live", code: "rate_limited" });
    expect(await live(asFetch(() => res(200, { mentions: [{ id: "x" }] }))).listenerMentions(q)).toEqual({ status: "error", mode: "live", code: "bad_data" });
  });
});

describe("sample source", () => {
  it("keeps the labelled sample alerts and invents no Listener posts", async () => {
    const a = await sampleSource.monitorAlerts(q);
    expect(a).toMatchObject({ status: "ok", mode: "sample", isSample: true });
    expect(await sampleSource.listenerMentions(q)).toEqual({ status: "empty", mode: "sample", reason: "no_data" });
  });
});
