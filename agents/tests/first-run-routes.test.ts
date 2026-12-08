// A3: GET /projects/first-run, the status the onboarding panel polls. A read: no consent, no side effect.
import { describe, expect, it, vi } from "vitest";
import { START_ROUTES } from "../src/projects/access";
import { createFirstRun, FIRST_RUN_STALE_MS, memoryFirstRunStore, type FirstRunDeps } from "../src/projects/first-run";
import { createFirstRunClassConfirm } from "../src/projects/first-run-class";
import { memoryProjectStore } from "../src/projects/store";
import { memoryInboxStore } from "../src/inbox/store";
import { createFirstRunRoutes } from "../src/projects/first-run-routes";

const token = "t".repeat(32);
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "alice", "x-wisentry-project": "proj-a" };
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };

function setup(over: { status?: () => Promise<never>; deps?: Partial<FirstRunDeps> } = {}) {
  const store = memoryFirstRunStore();
  const fr = createFirstRun({ store, allowed: async () => true, classes: async () => ({ cls: "b2c", packRef: "b2c@1", allowed: new Set(["gsc"]) }), projects: { businessClass: async () => "b2c" }, onboardingFinalized: async () => true, seed: async () => "done", crawl: async () => ({ status: "no_site" }), gscProperty: async () => undefined, pullGsc: async () => ({ status: "busy" }), ...over.deps });
  const svc = over.status ? { ...fr, status: over.status } : fr;
  const routes = createFirstRunRoutes({ firstRun: svc, internalToken: token }) as unknown as Route[];
  const call = async (headers: Record<string, string> = good) => {
    const h = new Headers(headers);
    const c = { req: { header: (n: string) => h.get(n) ?? undefined, url: "http://agents/projects/first-run" }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) };
    const res = await routes.find((r) => r.method === "GET" && r.path === "/projects/first-run")!.handler(c);
    return { status: res.status, body: (await res.json()) as any };
  };
  return { fr, routes, call };
}

describe("GET /projects/first-run", () => {
  it("reads not_started, then the finished steps", async () => {
    const { fr, call } = setup({ deps: { onboardingFinalized: async () => false } });
    expect(await call()).toEqual({ status: 200, body: { status: "not_started" } });
    const k = await fr.kick("proj-a");
    if (k.status === "started") await k.done;
    const r = await call();
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: "done", steps: { seed: { state: "done" }, crawl: { state: "skipped", code: "no_site" }, gsc: { state: "skipped", code: "not_connected" } } });
  });

  it("returns the pack ref the run started under", async () => {
    const { fr, call } = setup();
    const k = await fr.kick("proj-a");
    if (k.status === "started") await k.done;
    expect((await call()).body.packRef).toBe("b2c@1");
  });

  it("returns no_class when the first run could not read the class", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { call } = setup({ status: async () => ({ status: "not_started", code: "no_class" }) as never });
    expect(await call()).toEqual({ status: 200, body: { status: "not_started", code: "no_class" } });
    warn.mockRestore();
  });

  it("returns class_set, read from stored state, when the class is saved but no run was claimed", async () => {
    const { call } = setup();
    expect(await call()).toEqual({ status: 200, body: { status: "not_started", code: "class_set" } });
  });

  it("returns consent_required, read from stored state, when the owner has not accepted the current terms", async () => {
    const { call } = setup({ deps: { allowed: async () => false } });
    expect(await call()).toEqual({ status: 200, body: { status: "not_started", code: "consent_required" } });
  });

  it("a status read that throws (onboarding, consent or the stored class) answers 503 without detail", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const boom = async () => { throw new Error("db down for jo@acme.io idea"); };
    for (const deps of [{ onboardingFinalized: boom }, { allowed: boom }, { projects: { businessClass: boom } }] as Partial<FirstRunDeps>[]) {
      const { call } = setup({ deps });
      expect(await call()).toEqual({ status: 503, body: { error: "Unavailable" } });
    }
    expect(warn.mock.calls.flat().join(" ")).not.toMatch(/acme|idea/);
    warn.mockRestore();
  });

  it("a view that fails the schema answers 503 and never passes on", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const bad of [{ status: "done", packRef: "b2b@1 <b>" }, { status: "done", steps: { seed: { state: "done", message: "jo@acme.io" } } }, { status: "odd" }]) {
      const { call } = setup({ status: async () => bad as never });
      expect(await call()).toEqual({ status: 503, body: { error: "Unavailable" } });
    }
    warn.mockRestore();
  });

  it("only answers for the caller's own project (identity from the gateway headers)", async () => {
    const { fr, call } = setup();
    const k = await fr.kick("proj-a");
    if (k.status === "started") await k.done;
    expect((await call({ ...good, "x-wisentry-project": "proj-b" })).body).toEqual({ status: "not_started", code: "class_set" });
    expect((await call({ ...good, authorization: "Bearer wrong" })).status).toBe(403);
  });

  it("is a read: it starts nothing and is not a run-starting route", async () => {
    const kick = vi.fn();
    const { fr, call } = setup();
    (fr as { kick: unknown }).kick = kick;
    await call();
    expect(kick).not.toHaveBeenCalled();
    expect(START_ROUTES.some((r) => r.path.test("/projects/first-run"))).toBe(false);
  });

  it("a failed run reads failed with its steps, and a run left running past the stale threshold reads failed with code stale", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = setup({ deps: { seed: async () => { throw new Error("db down"); } } });
    const k = await a.fr.kick("proj-a");
    if (k.status === "started") await k.done;
    expect((await a.call()).body).toMatchObject({ status: "failed", steps: { seed: { state: "failed" } } });
    let now = new Date(Date.UTC(2026, 10, 19, 9, 0));
    const b = setup({ deps: { clock: () => now, crawl: () => new Promise(() => {}) } });
    await b.fr.kick("proj-a");
    now = new Date(now.getTime() + FIRST_RUN_STALE_MS + 1);
    expect((await b.call()).body).toMatchObject({ status: "failed", code: "stale" });
    warn.mockRestore();
  });

  it("a store failure answers 503 without detail", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { call } = setup({ status: async () => { throw new Error("db down for proj-a"); } });
    expect(await call()).toEqual({ status: 503, body: { error: "Unavailable" } });
    warn.mockRestore();
  });
});

describe("POST /projects/first-run/class", () => {
  type Confirm = NonNullable<Parameters<typeof createFirstRunRoutes>[0]["confirmClass"]>;
  function post(confirmClass: Confirm | undefined, body: unknown, headers: Record<string, string> = good) {
    const { fr } = setup();
    const routes = createFirstRunRoutes({ firstRun: fr, internalToken: token, confirmClass }) as unknown as Route[];
    const h = new Headers(headers);
    const c = { req: { header: (n: string) => h.get(n) ?? undefined, url: "http://agents/projects/first-run/class", json: async () => body }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) };
    const route = routes.find((r) => r.method === "POST" && r.path === "/projects/first-run/class");
    return route ? route.handler(c).then(async (res) => ({ status: res.status, body: (await res.json()) as any })) : Promise.resolve(undefined);
  }

  it("confirms the caller's project with the picked class and returns the outcome and the view", async () => {
    const view = { status: "running" as const, steps: {}, startedAt: "2026-11-19T09:00:00.000Z", packRef: "b2b@1" };
    const confirm = vi.fn<Confirm>(async () => ({ ok: true, outcome: "started", view }));
    expect(await post(confirm, { class: "b2b" })).toEqual({ status: 200, body: { outcome: "started", view } });
    expect(confirm).toHaveBeenCalledWith("proj-a", "b2b");
  });

  it("a retry body {retry: true} confirms the caller's project with no class, so the stored class is kept", async () => {
    const confirm = vi.fn<Confirm>(async () => ({ ok: true, outcome: "already", view: { status: "running" } }));
    expect(await post(confirm, { retry: true })).toEqual({ status: 200, body: { outcome: "already", view: { status: "running" } } });
    expect(confirm).toHaveBeenCalledWith("proj-a", undefined);
  });

  it("a retry body on a failed run, with the real confirm wired, starts the run again for the header project and writes no class", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const projects = memoryProjectStore();
    await projects.claim("proj-a", "alice");
    const T = new Date(Date.UTC(2026, 10, 19, 9, 0));
    await projects.setClass("proj-a", "b2b", T);
    const fail = { on: true };
    const fr = createFirstRun({ store: memoryFirstRunStore(), allowed: async () => true, classes: async () => ({ cls: "b2b", packRef: "b2b@1", allowed: new Set(["gsc"]) }), projects, onboardingFinalized: async () => true, clock: () => T, seed: async () => { if (fail.on) throw new Error("db down"); return "done"; }, crawl: async () => ({ status: "no_site" }), gscProperty: async () => undefined, pullGsc: async () => ({ status: "busy" }) });
    const k = await fr.kick("proj-a");
    if (k.status === "started") await k.done;
    fail.on = false;
    const confirm = createFirstRunClassConfirm({ projects, firstRun: fr, allowed: async () => true, onboardingFinalized: async () => true, clock: () => T, classChange: { projects, inbox: memoryInboxStore(), briefs: { latestVersion: async () => 0 }, onboardingActive: async () => false, clock: () => T } });
    const r = await post(confirm, { retry: true });
    expect(r).toMatchObject({ status: 200, body: { outcome: "started", view: { status: "running", packRef: "b2b@1" } } });
    expect(await projects.classEvents("proj-a")).toHaveLength(1);
    warn.mockRestore();
  });

  it("answers 202 when the change waits for approval in the inbox", async () => {
    expect(await post(async () => ({ ok: true, outcome: "change_requested" }), { class: "b2c" })).toEqual({ status: 202, body: { outcome: "change_requested" } });
  });

  it("answers 409 with the refusal code", async () => {
    for (const error of ["onboarding", "busy", "not_allowed", "daily_limit"] as const) {
      expect(await post(async () => ({ ok: false, error }), { class: "b2c" })).toEqual({ status: 409, body: { error } });
    }
  });

  it("checks the body with zod: an unknown class, extra keys or no body are 400 and nothing is called", async () => {
    const confirm = vi.fn<Confirm>();
    for (const bad of [{ class: "b2g" }, { class: "b2c", projectId: "proj-b" }, null, "b2c", { class: ["b2c"] }, {}, { retry: false }, { retry: "yes" }, { retry: true, class: "b2c" }]) {
      expect(await post(confirm, bad)).toEqual({ status: 400, body: { error: "invalid_request" } });
    }
    expect(confirm).not.toHaveBeenCalled();
  });

  it("no identity is 403 and nothing is called", async () => {
    const confirm = vi.fn<Confirm>();
    expect((await post(confirm, { class: "b2c" }, { ...good, authorization: "Bearer wrong" }))?.status).toBe(403);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("a throw or a view that fails the schema is 503 without detail", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await post(async () => { throw new Error("db down jo@acme.io"); }, { class: "b2c" })).toEqual({ status: 503, body: { error: "Unavailable" } });
    expect(await post(async () => ({ ok: true, outcome: "started", view: { status: "done", packRef: "b2b@1 <b>" } as never }), { class: "b2c" })).toEqual({ status: 503, body: { error: "Unavailable" } });
    expect(warn.mock.calls.flat().join(" ")).not.toMatch(/acme/);
    warn.mockRestore();
  });

  it("is mounted only when the confirm is wired, and it is a run-starting route (consent)", async () => {
    expect(await post(undefined, { class: "b2c" })).toBeUndefined();
    expect(START_ROUTES.some((r) => r.method === "POST" && r.path.test("/projects/first-run/class"))).toBe(true);
  });
});
