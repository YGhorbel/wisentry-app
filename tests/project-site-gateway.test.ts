import { describe, expect, it, vi } from "vitest";
import { handleProjectSite } from "@/server/agents/project-site";

const config = { baseUrl: "http://agents", token: "t".repeat(32), timeoutMs: 1000 };
const dev = { DEPLOY_ENV: "development" };
const noLimit = { hit: () => true } as never;
const view = { siteUrl: "https://example.com", siteUrlSource: "stored", gscProperty: "sc-domain:example.com" };
const req = (method: string, body?: unknown, url = "http://localhost/api/projects/site") =>
  new Request(url, { method, headers: { origin: "http://localhost" }, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });
const d = (fetchFn: unknown, extra = {}) => ({ env: dev, config, fetchFn: fetchFn as typeof fetch, limiter: noLimit, ...extra });

describe("project site gateway", () => {
  it("is not available outside development", async () => {
    expect((await handleProjectSite(req("GET"), { env: { DEPLOY_ENV: "production" }, config })).status).toBe(404);
  });
  it("forwards GET with the gateway's identity, never the browser's", async () => {
    const fetchFn = vi.fn(async () => Response.json(view));
    const forged = new Request("http://localhost/api/projects/site", { headers: { "x-wisentry-user": "evil", "x-wisentry-project": "evil", authorization: "Bearer x" } });
    const r = await handleProjectSite(forged, d(fetchFn));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual(view);
    const [url, init] = (fetchFn.mock.calls as unknown as Array<[string, { method: string; headers: Record<string, string> }]>)[0]!;
    expect(url).toBe("http://agents/projects/site");
    expect(init.method).toBe("GET");
    expect(init.headers["x-wisentry-user"]).toBe("dev-user");
    expect(init.headers["x-wisentry-project"]).toBe("dev-project");
    expect(init.headers.authorization).toBe(`Bearer ${config.token}`);
  });
  it("forwards a valid PUT body and returns the view; null clears", async () => {
    const fetchFn = vi.fn(async () => Response.json(view));
    const r = await handleProjectSite(req("PUT", { siteUrl: null, gscProperty: "sc-domain:example.com" }), d(fetchFn));
    expect(r.status).toBe(200);
    const [url, init] = (fetchFn.mock.calls as unknown as Array<[string, { method: string; body: string }]>)[0]!;
    expect(url).toBe("http://agents/projects/site");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({ siteUrl: null, gscProperty: "sc-domain:example.com" });
  });
  it("rejects a bad PUT body with 400 before any upstream call", async () => {
    const fetchFn = vi.fn();
    for (const body of [{}, { siteUrl: 5 }, { siteUrl: "x", extra: 1 }, { gscProperty: "a".repeat(301) }, "not json", "[]"]) {
      expect((await handleProjectSite(req("PUT", body), d(fetchFn))).status).toBe(400);
    }
    expect((await handleProjectSite(req("PUT", JSON.stringify({ siteUrl: "a".repeat(5000) })), d(fetchFn))).status).toBe(400);
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("only GET and PUT pass", async () => {
    const fetchFn = vi.fn();
    for (const m of ["POST", "PATCH", "DELETE"]) expect((await handleProjectSite(req(m, {}), d(fetchFn))).status).toBe(404);
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("passes 400, 422, 403 consent and 404 codes through", async () => {
    const up = (status: number, body: unknown) => d(vi.fn(async () => Response.json(body, { status })));
    const put = { siteUrl: "https://example.com" };
    let r = await handleProjectSite(req("PUT", put), up(400, { error: "invalid_request" }));
    expect([r.status, await r.json()]).toEqual([400, { error: "invalid_request" }]);
    r = await handleProjectSite(req("PUT", put), up(422, { error: "gsc_not_configured" }));
    expect([r.status, await r.json()]).toEqual([422, { error: "gsc_not_configured" }]);
    r = await handleProjectSite(req("PUT", put), up(422, { error: "gsc_property_not_accessible" }));
    expect([r.status, await r.json()]).toEqual([422, { error: "gsc_property_not_accessible" }]);
    r = await handleProjectSite(req("PUT", put), up(403, { error: "consent_required", version: "v1" }));
    expect([r.status, await r.json()]).toEqual([403, { error: "consent_required", version: "v1" }]);
    r = await handleProjectSite(req("GET"), up(404, { error: "Not found" }));
    expect(r.status).toBe(404);
  });
  it("maps an unknown 422 code and other upstream failures to 502", async () => {
    const up = (status: number, body: unknown) => d(vi.fn(async () => Response.json(body, { status })));
    expect((await handleProjectSite(req("PUT", { siteUrl: "x" }), up(422, { error: "LINKUP_API_KEY" }))).status).toBe(502);
    expect((await handleProjectSite(req("GET"), up(502, { error: "upstream_error" }))).status).toBe(502);
    expect((await handleProjectSite(req("GET"), up(503, { error: "Unavailable" }))).status).toBe(502);
    expect((await handleProjectSite(req("GET"), up(500, {}))).status).toBe(502);
  });
  it("returns 502 when the upstream view fails validation", async () => {
    const up = (b: unknown) => d(vi.fn(async () => Response.json(b)));
    expect((await handleProjectSite(req("GET"), up({ siteUrlSource: "maybe" }))).status).toBe(502);
    expect((await handleProjectSite(req("GET"), up({ ...view, secret: "x" }))).status).toBe(502);
  });
  it("answers 503 without config and 429 when limited", async () => {
    expect((await handleProjectSite(req("GET"), { env: dev, config: null, limiter: noLimit })).status).toBe(503);
    expect((await handleProjectSite(req("GET"), d(vi.fn(), { limiter: { hit: () => false } }))).status).toBe(429);
  });
  it("leaks no url, key, path or token in an error response or log", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const throwing = vi.fn(async () => { throw new Error("https://secret.example/x LINKUP_API_KEY /home/x/key.json"); });
    const r = await handleProjectSite(req("PUT", { siteUrl: "https://private-idea.example" }), d(throwing));
    const text = (await r.text()) + JSON.stringify(spy.mock.calls);
    spy.mockRestore();
    expect(r.status).toBe(502);
    for (const s of ["secret.example", "private-idea", "LINKUP_API_KEY", "/home", config.token, "http://agents"]) expect(text).not.toContain(s);
  });
});
