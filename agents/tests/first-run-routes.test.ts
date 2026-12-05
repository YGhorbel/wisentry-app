// A3: GET /projects/first-run, the status the onboarding panel polls. A read: no consent, no side effect.
import { describe, expect, it, vi } from "vitest";
import { START_ROUTES } from "../src/projects/access";
import { createFirstRun, memoryFirstRunStore } from "../src/projects/first-run";
import { createFirstRunRoutes } from "../src/projects/first-run-routes";

const token = "t".repeat(32);
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "alice", "x-wisentry-project": "proj-a" };
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };

function setup(over: { status?: () => Promise<never> } = {}) {
  const store = memoryFirstRunStore();
  const fr = createFirstRun({ store, allowed: async () => true, classes: async () => ({ cls: "b2c", packRef: "b2c@1", allowed: new Set(["gsc"]) }), seed: async () => "done", crawl: async () => ({ status: "no_site" }), gscProperty: async () => undefined, pullGsc: async () => ({ status: "busy" }) });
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
    const { fr, call } = setup();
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
    expect((await call({ ...good, "x-wisentry-project": "proj-b" })).body).toEqual({ status: "not_started" });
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

  it("a store failure answers 503 without detail", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { call } = setup({ status: async () => { throw new Error("db down for proj-a"); } });
    expect(await call()).toEqual({ status: 503, body: { error: "Unavailable" } });
    warn.mockRestore();
  });
});
