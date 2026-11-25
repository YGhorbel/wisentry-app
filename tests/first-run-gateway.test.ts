import { describe, expect, it, vi } from "vitest";
import { handleFirstRun, handleFirstRunClass } from "@/server/agents/first-run";

const config = { baseUrl: "http://agents", token: "t".repeat(32), timeoutMs: 1000 };
const dev = { DEPLOY_ENV: "development" };
const noLimit = { hit: () => true } as never;
const done = { status: "done", steps: { seed: { state: "done" }, crawl: { state: "skipped", code: "no_site" }, gsc: { state: "skipped", code: "not_connected" } }, startedAt: "2026-11-19T09:00:00.000Z", finishedAt: "2026-11-19T09:01:00.000Z" };
const req = (method = "GET", headers: Record<string, string> = {}) => new Request("http://localhost/api/projects/first-run", { method, headers });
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

  it("passes the class_set code through (class saved, run not started)", async () => {
    const classSet = { status: "not_started", code: "class_set" };
    const r = await handleFirstRun(req(), d(async () => Response.json(classSet)));
    expect([r.status, await r.json()]).toEqual([200, classSet]);
  });

  it("passes the consent_required code through (terms not accepted, run not started)", async () => {
    const consent = { status: "not_started", code: "consent_required" };
    const r = await handleFirstRun(req(), d(async () => Response.json(consent)));
    expect([r.status, await r.json()]).toEqual([200, consent]);
  });

  it("passes a failed run and a stale run (failed, code stale) through: the panel offers the retry on both", async () => {
    const failed = { ...done, status: "failed", steps: { ...done.steps, seed: { state: "failed", code: "error" } }, packRef: "b2b@1" };
    const stale = { status: "failed", code: "stale", steps: {}, startedAt: "2026-11-19T09:00:00.000Z", packRef: "b2b@1" };
    for (const v of [failed, stale]) {
      const r = await handleFirstRun(req(), d(async () => Response.json(v)));
      expect([r.status, await r.json()]).toEqual([200, v]);
    }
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

describe("first run class gateway (POST /api/projects/first-run/class)", () => {
  const post = (body: unknown, method = "POST", headers: Record<string, string> = {}) =>
    new Request("http://localhost/api/projects/first-run/class", { method, headers: { "content-type": "application/json", origin: "http://localhost", ...headers }, ...(method === "GET" ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });
  const view = { status: "running", steps: {}, startedAt: "2026-11-19T09:00:00.000Z", packRef: "b2b@1" };

  it("is not available outside development (no session)", async () => {
    expect((await handleFirstRunClass(post({ class: "b2b" }), { env: { DEPLOY_ENV: "production" }, config })).status).toBe(404);
  });

  it("forwards the checked body with the gateway's identity, never the browser's, and returns the outcome and the view", async () => {
    const fetchFn = vi.fn(async () => Response.json({ outcome: "started", view }));
    const r = await handleFirstRunClass(post({ class: "b2b" }, "POST", { "x-wisentry-user": "evil", "x-wisentry-project": "evil" }), d(fetchFn));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual({ outcome: "started", view });
    const [url, init] = (fetchFn.mock.calls as unknown as Array<[string, { method: string; body: string; headers: Record<string, string> }]>)[0]!;
    expect(url).toBe("http://agents/projects/first-run/class");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ class: "b2b" });
    expect(init.headers["x-wisentry-user"]).toBe("dev-user");
    expect(init.headers["x-wisentry-project"]).toBe("dev-project");
    expect(init.headers.authorization).toBe(`Bearer ${config.token}`);
  });

  it("forwards a retry body {retry: true} as is, with no class", async () => {
    const fetchFn = vi.fn(async () => Response.json({ outcome: "started", view }));
    const r = await handleFirstRunClass(post({ retry: true }), d(fetchFn));
    expect([r.status, await r.json()]).toEqual([200, { outcome: "started", view }]);
    const [, init] = (fetchFn.mock.calls as unknown as Array<[string, { body: string }]>)[0]!;
    expect(JSON.parse(init.body)).toEqual({ retry: true });
  });

  it("a retry of a failed run passes the started view, or an already with the view still failed, through as is", async () => {
    const failed = { status: "failed", code: "stale", steps: {}, startedAt: "2026-11-19T08:00:00.000Z", packRef: "b2b@1" };
    for (const body of [{ outcome: "started", view }, { outcome: "already", view: failed }]) {
      const r = await handleFirstRunClass(post({ retry: true }), d(async () => Response.json(body)));
      expect([r.status, await r.json()]).toEqual([200, body]);
    }
  });

  it("checks the body with zod before any upstream call: unknown class, extra keys, bad JSON or a large body are 400", async () => {
    const fetchFn = vi.fn();
    for (const bad of [{ class: "b2g" }, { class: "b2c", projectId: "proj-b" }, "{not json", { class: "b2c", pad: "x".repeat(600) }, null, {}, { retry: false }, { retry: true, class: "b2c" }]) {
      const r = await handleFirstRunClass(post(bad), d(fetchFn));
      expect(r.status).toBe(400);
      expect(await r.json()).toEqual({ error: "invalid_request" });
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("only POST passes", async () => {
    const fetchFn = vi.fn();
    for (const m of ["GET", "PUT", "PATCH", "DELETE"]) expect((await handleFirstRunClass(post({ class: "b2c" }, m), d(fetchFn))).status).toBe(404);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("answers 503 without config and 429 when rate limited, before any upstream call", async () => {
    const fetchFn = vi.fn();
    expect((await handleFirstRunClass(post({ class: "b2c" }), { env: dev, config: null, fetchFn: fetchFn as never })).status).toBe(503);
    expect((await handleFirstRunClass(post({ class: "b2c" }), d(fetchFn, { limiter: { hit: () => false } }))).status).toBe(429);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("passes change_requested (202), the refusal codes (409) and consent_required (403)", async () => {
    const r = await handleFirstRunClass(post({ class: "b2c" }), d(async () => Response.json({ outcome: "change_requested" }, { status: 202 })));
    expect([r.status, await r.json()]).toEqual([202, { outcome: "change_requested" }]);
    for (const error of ["onboarding", "busy", "not_allowed", "daily_limit"]) {
      const x = await handleFirstRunClass(post({ class: "b2c" }), d(async () => Response.json({ error }, { status: 409 })));
      expect([x.status, await x.json()]).toEqual([409, { error }]);
    }
    const c = await handleFirstRunClass(post({ class: "b2c" }), d(async () => Response.json({ error: "consent_required", version: "2026-11-16" }, { status: 403 })));
    expect([c.status, await c.json()]).toEqual([403, { error: "consent_required", version: "2026-11-16" }]);
  });

  it("passes the consent version on a 403 only, as the project site gateway does", async () => {
    const bare = await handleFirstRunClass(post({ class: "b2c" }), d(async () => Response.json({ error: "consent_required" }, { status: 403 })));
    expect([bare.status, await bare.json()]).toEqual([403, { error: "consent_required" }]);
    const refusal = await handleFirstRunClass(post({ class: "b2c" }), d(async () => Response.json({ error: "busy", version: "2026-11-16" }, { status: 409 })));
    expect([refusal.status, await refusal.json()]).toEqual([409, { error: "busy" }]);
  });

  it("an unknown outcome or code, a view outside the schema, an upstream error or a network failure is a plain 502, and logs hold no body", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const fetchFn of [
      async () => Response.json({ outcome: "started", view: { status: "done", steps: { seed: { state: "done", message: "SECRET" } } } }),
      async () => Response.json({ outcome: "SECRET" }),
      async () => Response.json({ outcome: "change_requested", itemId: "SECRET" }, { status: 202 }),
      async () => Response.json({ error: "SECRET" }, { status: 409 }),
      async () => Response.json({ error: "Unavailable", detail: "SECRET" }, { status: 503 }),
      async () => { throw new Error("SECRET connect"); },
    ]) {
      const r = await handleFirstRunClass(post({ class: "b2c" }), d(fetchFn));
      expect(r.status).toBe(502);
      expect(JSON.stringify(await r.json())).not.toMatch(/SECRET/);
    }
    expect(err.mock.calls.flat().join(" ")).not.toMatch(/SECRET/);
    err.mockRestore();
  });
});
