import { describe, expect, it, vi } from "vitest";
import { decideItem, type InboxDeps } from "../src/inbox/service";
import { memoryInboxStore } from "../src/inbox/store";
import { memoryInsightStore } from "../src/insights/store";
import { emptyBrief } from "../src/brief/schema";
import { memoryBriefStore } from "../src/brief/service";
import { CLASS_CHANGE_RUN_KIND, MAX_CLASS_REQUESTS_PER_DAY, briefNeedsRerun, classChangeHook, createClassChangeRoutes, requestClassChange, type ClassChangeDeps } from "../src/projects/class-change";
import { START_ROUTES } from "../src/projects/access";
import { memoryProjectStore } from "../src/projects/store";
import { CLASS_PACKS, type BusinessClass } from "../src/registry/classes";
import { memorySpendStore } from "../src/spend/store";

/** C4 of ADR #179: a class change after onboarding goes through the brief_change inbox gate, at most once per UTC day. Fakes only. */
const token = "t".repeat(32);
const DAY1 = new Date("2026-11-19T09:00:00Z"), DAY1_LATE = new Date("2026-11-19T23:59:00Z"), DAY2 = new Date("2026-11-20T00:01:00Z");

async function mk(o: { cls?: BusinessClass | null; onboarding?: boolean } = {}) {
  const projects = memoryProjectStore(), inbox = memoryInboxStore(), briefs = memoryBriefStore();
  await projects.claim("proj-a", "alice");
  if (o.cls !== null) await projects.setClass("proj-a", o.cls ?? "b2c", new Date("2026-11-01T00:00:00Z"));
  let now = DAY1;
  const clock = () => now;
  const d: ClassChangeDeps = { projects, inbox, briefs, onboardingActive: async () => !!o.onboarding, clock };
  const svc: InboxDeps = { inbox, insights: memoryInsightStore(), spend: memorySpendStore(), caps: { projectUsd: 5, totalUsd: 50 }, clock, resumeWorkflow: vi.fn(async () => {}), classChange: classChangeHook(d) };
  const decide = (id: string, action: "approve" | "decline") => decideItem(svc, { projectId: "proj-a", userId: "alice", id, action });
  return { projects, inbox, briefs, d, svc, decide, at: (t: Date) => { now = t; } };
}
const changes = async (m: Awaited<ReturnType<typeof mk>>) => (await m.projects.classEvents("proj-a")).filter((e) => e.source === "founder_changed");

describe("requestClassChange", () => {
  it("opens one brief_change item with ids and enums only, and changes nothing yet", async () => {
    const m = await mk();
    const r = await requestClassChange(m.d, { projectId: "proj-a", to: "b2b" });
    if (!r.ok) throw new Error(r.error);
    const item = await m.inbox.get("proj-a", r.itemId);
    expect(item).toMatchObject({ gate: "brief_change", runKind: CLASS_CHANGE_RUN_KIND, runId: "class-change:2026-11-19", status: "open", detail: { kind: "class_change", from: "b2c", to: "b2b" }, resume: { kind: "none", actions: ["approve", "decline"] } });
    expect(await m.projects.businessClass("proj-a")).toBe("b2c");
  });
  it("refuses while onboarding is open, without a class, for the same class, and a second request the same UTC day", async () => {
    expect(await requestClassChange((await mk({ onboarding: true })).d, { projectId: "proj-a", to: "b2b" })).toEqual({ ok: false, error: "onboarding" });
    expect(await requestClassChange((await mk({ cls: null })).d, { projectId: "proj-a", to: "b2b" })).toEqual({ ok: false, error: "no_class" });
    expect(await requestClassChange((await mk()).d, { projectId: "proj-a", to: "b2c" })).toEqual({ ok: false, error: "same_class" });
    const m = await mk();
    expect((await requestClassChange(m.d, { projectId: "proj-a", to: "b2b" })).ok).toBe(true);
    m.at(DAY1_LATE);
    expect(await requestClassChange(m.d, { projectId: "proj-a", to: "b2b2c" })).toEqual({ ok: false, error: "daily_limit" });
    m.at(DAY2);
    expect((await requestClassChange(m.d, { projectId: "proj-a", to: "b2b2c" })).ok).toBe(true);
  });
  it("a declined request does not use up the day: only an open or approved one counts (C5 4c)", async () => {
    const m = await mk();
    const first = await requestClassChange(m.d, { projectId: "proj-a", to: "b2b" });
    if (!first.ok) throw new Error(first.error);
    expect(await m.decide(first.itemId, "decline")).toEqual({ ok: true, status: "declined" });
    m.at(DAY1_LATE);
    const second = await requestClassChange(m.d, { projectId: "proj-a", to: "b2b2c" });
    if (!second.ok) throw new Error(second.error);
    expect(second.itemId).not.toBe(first.itemId);
    expect(await m.inbox.get("proj-a", second.itemId)).toMatchObject({ status: "open", runId: "class-change:2026-11-19:2", detail: { to: "b2b2c" } });
    // the second one is open, so a third the same day is the limit
    expect(await requestClassChange(m.d, { projectId: "proj-a", to: "b2b" })).toEqual({ ok: false, error: "daily_limit" });
    expect(await m.decide(second.itemId, "approve")).toEqual({ ok: true, status: "approved" });
    // approved today: still the limit, even once that item is no longer open
    expect(await requestClassChange(m.d, { projectId: "proj-a", to: "b2b" })).toEqual({ ok: false, error: "daily_limit" });
  });
  it("an expired or cancelled request does not count either, and declines are capped per day", async () => {
    const m = await mk();
    const first = await requestClassChange(m.d, { projectId: "proj-a", to: "b2b" });
    if (!first.ok) throw new Error(first.error);
    await m.inbox.decide("proj-a", first.itemId, "cancelled", "system", DAY1);
    let last = await requestClassChange(m.d, { projectId: "proj-a", to: "b2b" });
    for (let i = 0; i < 10 && last.ok; i++) {
      await m.decide(last.itemId, "decline");
      last = await requestClassChange(m.d, { projectId: "proj-a", to: "b2b" });
    }
    expect(last).toEqual({ ok: false, error: "daily_limit" });
    expect((await m.inbox.list("proj-a")).length).toBe(MAX_CLASS_REQUESTS_PER_DAY);
  });
  it("refuses when the class already changed today", async () => {
    const m = await mk();
    await m.projects.setClass("proj-a", "b2b", DAY1);
    expect(await requestClassChange(m.d, { projectId: "proj-a", to: "b2b2c" })).toEqual({ ok: false, error: "daily_limit" });
  });
});

describe("deciding a class change", () => {
  it("approve sets the class through setClass, which logs founder_changed", async () => {
    const m = await mk();
    const r = await requestClassChange(m.d, { projectId: "proj-a", to: "b2b" });
    if (!r.ok) throw new Error(r.error);
    expect(await m.decide(r.itemId, "approve")).toEqual({ ok: true, status: "approved" });
    expect(await m.projects.businessClass("proj-a")).toBe("b2b");
    expect(await changes(m)).toEqual([expect.objectContaining({ from: "b2c", to: "b2b", source: "founder_changed", at: DAY1 })]);
  });
  it("C5: approve marks the Brief as needing a re-run until a newer Brief version lands; no model call", async () => {
    const m = await mk();
    await m.briefs.insert({ ...emptyBrief({ projectId: "proj-a", createdBy: "site" }), version: 1 });
    expect(await briefNeedsRerun(m.d, "proj-a")).toBe(false);
    const r = await requestClassChange(m.d, { projectId: "proj-a", to: "b2b" });
    if (!r.ok) throw new Error(r.error);
    expect(await briefNeedsRerun(m.d, "proj-a")).toBe(false); // asked, not approved yet
    await m.decide(r.itemId, "approve");
    expect(await m.projects.briefRerunFrom("proj-a")).toBe(1);
    expect(await briefNeedsRerun(m.d, "proj-a")).toBe(true);
    await m.briefs.insert({ ...emptyBrief({ projectId: "proj-a", createdBy: "site" }), version: 2 });
    expect(await briefNeedsRerun(m.d, "proj-a")).toBe(false);
  });
  it("C5: a project with no Brief yet is marked from version 0, and a decline marks nothing", async () => {
    const m = await mk();
    const r = await requestClassChange(m.d, { projectId: "proj-a", to: "b2b" });
    if (!r.ok) throw new Error(r.error);
    await m.decide(r.itemId, "decline");
    expect(await briefNeedsRerun(m.d, "proj-a")).toBe(false);
    m.at(DAY2);
    const r2 = await requestClassChange(m.d, { projectId: "proj-a", to: "b2b" });
    if (!r2.ok) throw new Error(r2.error);
    await m.decide(r2.itemId, "approve");
    expect(await m.projects.briefRerunFrom("proj-a")).toBe(0);
    expect(await briefNeedsRerun(m.d, "proj-a")).toBe(true);
  });
  it("decline changes nothing", async () => {
    const m = await mk();
    const r = await requestClassChange(m.d, { projectId: "proj-a", to: "b2b" });
    if (!r.ok) throw new Error(r.error);
    expect(await m.decide(r.itemId, "decline")).toEqual({ ok: true, status: "declined" });
    expect(await m.projects.businessClass("proj-a")).toBe("b2c");
    expect(await changes(m)).toEqual([]);
  });
  it("an approval on a day the class already changed is refused and the item stays open", async () => {
    const m = await mk();
    m.at(new Date("2026-11-18T22:00:00Z"));
    const r = await requestClassChange(m.d, { projectId: "proj-a", to: "b2b" });
    if (!r.ok) throw new Error(r.error);
    m.at(DAY1);
    await m.projects.setClass("proj-a", "b2b2c", DAY1); // changed today by another path
    expect(await m.decide(r.itemId, "approve")).toEqual({ ok: false, error: "refused" });
    expect((await m.inbox.get("proj-a", r.itemId))?.status).toBe("open");
    expect(await m.projects.businessClass("proj-a")).toBe("b2b2c");
    m.at(DAY2);
    expect(await m.decide(r.itemId, "approve")).toEqual({ ok: true, status: "approved" });
    expect(await m.projects.businessClass("proj-a")).toBe("b2b");
  });
  it("without the class change hook an approval fails and the item stays open", async () => {
    const m = await mk();
    const r = await requestClassChange(m.d, { projectId: "proj-a", to: "b2b" });
    if (!r.ok) throw new Error(r.error);
    const { classChange: _, ...bare } = m.svc;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await decideItem(bare, { projectId: "proj-a", userId: "alice", id: r.itemId, action: "approve" })).toEqual({ ok: false, error: "failed" });
    expect((await m.inbox.get("proj-a", r.itemId))?.status).toBe("open");
    expect(await m.projects.businessClass("proj-a")).toBe("b2c");
  });
  it("an item whose target is not a known class is refused, the class unchanged", async () => {
    const m = await mk();
    const { id } = await m.inbox.open({ projectId: "proj-a", gate: "brief_change", runKind: CLASS_CHANGE_RUN_KIND, runId: "class-change:x", now: DAY1, detail: { kind: "class_change", from: "b2c", to: "enterprise" }, resume: { kind: "none", actions: ["approve", "decline"] } });
    expect(await m.decide(id, "approve")).toEqual({ ok: false, error: "bad_action" });
    expect(await m.projects.businessClass("proj-a")).toBe("b2c");
  });
});

type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
describe("POST /projects/class", () => {
  const call = async (m: Awaited<ReturnType<typeof mk>>, body: unknown, headers: Record<string, string> = { authorization: `Bearer ${token}`, "x-wisentry-user": "alice", "x-wisentry-project": "proj-a" }) => {
    const route = (createClassChangeRoutes({ deps: m.d, internalToken: token }) as unknown as Route[]).find((r) => r.method === "POST" && r.path === "/projects/class")!;
    const h = new Headers(headers);
    const res = await route.handler({ req: { url: "http://x/projects/class", header: (n: string) => h.get(n) ?? undefined, json: async () => body }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) });
    return { status: res.status, body: await res.json() };
  };
  it("asks for the change in the inbox: 202 with the item id, the project from the gateway headers", async () => {
    const m = await mk();
    const r = await call(m, { class: "b2b" });
    expect(r.status).toBe(202);
    expect((await m.inbox.get("proj-a", r.body.itemId))?.detail).toMatchObject({ to: "b2b" });
  });
  it("403 without the gateway identity, 400 on a bad body, 409 with the refusal code", async () => {
    const m = await mk();
    expect((await call(m, { class: "b2b" }, { authorization: "Bearer wrong" })).status).toBe(403);
    expect((await call(m, { class: "enterprise" })).status).toBe(400);
    expect((await call(m, { class: "b2b", projectId: "proj-evil" })).status).toBe(400);
    expect(await call(m, { class: "b2c" })).toEqual({ status: 409, body: { error: "same_class" } });
  });
  it("needs consent: START_ROUTES lists it", () => {
    expect(START_ROUTES.some((r) => r.method === "POST" && r.path.test("/projects/class"))).toBe(true);
  });
});

describe("GET /projects/class (C5 widget filter)", () => {
  const get = async (m: Awaited<ReturnType<typeof mk>>, headers: Record<string, string> = { authorization: `Bearer ${token}`, "x-wisentry-user": "alice", "x-wisentry-project": "proj-a" }) => {
    const route = (createClassChangeRoutes({ deps: m.d, internalToken: token }) as unknown as Route[]).find((r) => r.method === "GET" && r.path === "/projects/class")!;
    const h = new Headers(headers);
    const res = await route.handler({ req: { url: "http://x/projects/class", header: (n: string) => h.get(n) ?? undefined }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) });
    return { status: res.status, body: await res.json() };
  };
  it("a b2b project gets its pack's widget ids, chips and label id, ids only", async () => {
    const r = await get(await mk({ cls: "b2b" }));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ class: "b2b", packRef: "b2b@1", audienceNoun: "buyers", widgets: CLASS_PACKS.b2b.widgets.show, chips: ["visibility", "share", "sentiment"], briefRerun: false });
    expect(r.body.widgets).not.toContain("persona-cards");
    expect(r.body.widgets).not.toContain("citation-reddit");
  });
  it("b2c keeps every widget; a null class reads as b2c's view with no class and no ref, and writes nothing", async () => {
    expect((await get(await mk())).body).toMatchObject({ class: "b2c", audienceNoun: "customers", widgets: CLASS_PACKS.b2c.widgets.show });
    expect(CLASS_PACKS.b2c.widgets.show).toContain("persona-cards");
    const m = await mk({ cls: null });
    expect((await get(m)).body).toMatchObject({ class: null, packRef: null, audienceNoun: "customers", widgets: CLASS_PACKS.b2c.widgets.show });
    expect(await m.projects.businessClass("proj-a")).toBeNull();
  });
  it("reports the Brief re-run flag after an approved change", async () => {
    const m = await mk();
    const r = await requestClassChange(m.d, { projectId: "proj-a", to: "b2b2c" });
    if (!r.ok) throw new Error(r.error);
    await m.decide(r.itemId, "approve");
    expect((await get(m)).body).toMatchObject({ class: "b2b2c", audienceNoun: "partners_and_users", briefRerun: true });
  });
  it("403 without the gateway identity; 503 when the store fails, the log without the project", async () => {
    const m = await mk();
    expect((await get(m, { authorization: "Bearer wrong" })).status).toBe(403);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    m.d.projects.businessClass = async () => { throw new Error("db down"); };
    expect(await get(m)).toEqual({ status: 503, body: { error: "Unavailable" } });
    expect(warn.mock.calls.map((c) => String(c[0])).join("")).not.toContain("proj-a");
    warn.mockRestore();
  });
  it("is a read: START_ROUTES does not gate it on consent", () => {
    expect(START_ROUTES.some((r) => r.method === "GET" && r.path.test("/projects/class"))).toBe(false);
  });
});
