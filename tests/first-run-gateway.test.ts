import { describe, expect, it, vi } from "vitest";
import { handleFirstRun } from "@/server/agents/first-run";

const config = { baseUrl: "http://agents", token: "t".repeat(32), timeoutMs: 1000 };
const dev = { DEPLOY_ENV: "development" };
const noLimit = { hit: () => true } as never;
const done = { status: "done", steps: { seed: { state: "done" }, crawl: { state: "skipped", code: "no_site" }, gsc: { state: "skipped", code: "not_connected" } }, startedAt: "2026-11-19T09:00:00.000Z", finishedAt: "2026-11-19T09:01:00.000Z" };
const req = (method = "GET", headers: Record<string, string> = {}) => new Request("http://web/api/projects/first-run", { method, headers });
const d = (fetchFn: unknown, extra = {}) => ({ env: dev, config, fetchFn: fetchFn as typeof fetch, limiter: noLimit, ...extra });

describe("first run gateway", () => {
  it("is not available outside development (no session)", async () => {
    expect((await handleFirstRun(req(), { env: { DEPLOY_ENV: "production" }, config })).status).toBe(404);
  });

  it("forwards GET with the gateway's identity, never the browser's", async () => {
    const fetchFn = vi.fn(async () => Response.json(done));
    const r = await handleFirstRun(req("GET", { "x-wisentry-user": "evil", "x-wisentry-project": "evil", authorization: "Bearer x" }), d(fetchFn));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual(done);
    const [url, init] = (fetchFn.mock.calls as unknown as Array<[string, { method: string; headers: Record<string, string> }]>)[0]!;
    expect(url).toBe("http://agents/projects/first-run");
    expect(init.method).toBe("GET");
    expect(init.headers["x-wisentry-user"]).toBe("dev-user");
    expect(init.headers["x-wisentry-project"]).toBe("dev-project");
    expect(init.headers.authorization).toBe(`Bearer ${config.token}`);
  });

  it("reads not_started as is", async () => {
    const r = await handleFirstRun(req(), d(async () => Response.json({ status: "not_started" })));
    expect(await r.json()).toEqual({ status: "not_started" });
  });

  it("passes the pack ref and the no_class code through", async () => {
    const withPack = { ...done, packRef: "b2b2c@1" };
    expect(await (await handleFirstRun(req(), d(async () => Response.json(withPack)))).json()).toEqual(withPack);
    const noClass = { status: "not_started", code: "no_class" };
    expect(await (await handleFirstRun(req(), d(async () => Response.json(noClass)))).json()).toEqual(noClass);
  });

  it("a pack ref outside the format is a plain 502, never passed on", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const packRef of ["b2b", "enterprise@1", "b2b@1 SECRET", "b2c@0", 7]) {
      const r = await handleFirstRun(req(), d(async () => Response.json({ ...done, packRef })));
      expect(r.status).toBe(502);
      expect(JSON.stringify(await r.json())).not.toMatch(/SECRET|enterprise/);
    }
    err.mockRestore();
  });

  it("only GET passes", async () => {
    const fetchFn = vi.fn();
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) expect((await handleFirstRun(req(m), d(fetchFn))).status).toBe(404);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("answers 503 without config and 429 when rate limited, before any upstream call", async () => {
    const fetchFn = vi.fn();
    expect((await handleFirstRun(req(), { env: dev, config: null, fetchFn: fetchFn as never })).status).toBe(503);
    expect((await handleFirstRun(req(), d(fetchFn, { limiter: { hit: () => false } }))).status).toBe(429);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("an upstream body that fails validation, an upstream error or a network failure is a plain 502, and logs hold no body", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const fetchFn of [
      async () => Response.json({ status: "done", steps: { seed: { state: "done", message: "SECRET idea text" } } }),
      async () => Response.json({ status: "weird" }),
      async () => Response.json({ error: "Unavailable", detail: "SECRET" }, { status: 503 }),
      async () => { throw new Error("SECRET connect"); },
    ]) {
      const r = await handleFirstRun(req(), d(fetchFn));
      expect(r.status).toBe(502);
      expect(JSON.stringify(await r.json())).not.toMatch(/SECRET/);
    }
    expect(err.mock.calls.flat().join(" ")).not.toMatch(/SECRET/);
    err.mockRestore();
  });

  it("an upstream 404 passes as Not found", async () => {
    const r = await handleFirstRun(req(), d(async () => Response.json({ error: "Not found" }, { status: 404 })));
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ error: "Not found" });
  });
});
