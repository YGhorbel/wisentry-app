import { describe, expect, it, vi } from "vitest";
import { WIDGET_IDS } from "@/lib/dashboard/widget-registry";
import { handleProjectClass, readClassView } from "@/server/agents/project-class";

const config = { baseUrl: "http://agents", token: "t".repeat(32), timeoutMs: 1000 };
const dev = { DEPLOY_ENV: "development" };
const noLimit = { hit: () => true } as never;
const view = {
  class: "b2b", packRef: "b2b@1", audienceNoun: "buyers", briefRerun: true,
  widgets: WIDGET_IDS.filter((id) => id !== "persona-cards" && id !== "citation-reddit"), chips: ["visibility", "share", "sentiment"],
};
const itemId = "inb_" + "a1".repeat(10);
const req = (method: string, body?: unknown) =>
  new Request("http://localhost/api/projects/class", { method, headers: { origin: "http://localhost" }, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });
const d = (fetchFn: unknown, extra = {}) => ({ env: dev, config, fetchFn: fetchFn as typeof fetch, limiter: noLimit, ...extra });
const up = (status: number, body: unknown) => d(vi.fn(async () => Response.json(body, { status })));
type Call = [string, { method: string; body?: string; headers: Record<string, string> }];

describe("project class gateway", () => {
  it("is not available outside development", async () => {
    const fetchFn = vi.fn();
    expect((await handleProjectClass(req("GET"), { env: { DEPLOY_ENV: "production" }, config, fetchFn })).status).toBe(404);
    expect((await handleProjectClass(req("POST", { class: "b2b" }), { env: {}, config, fetchFn })).status).toBe(404);
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("GET forwards with the gateway's identity and returns the checked view", async () => {
    const fetchFn = vi.fn(async () => Response.json(view));
    const forged = new Request("http://localhost/api/projects/class", { headers: { "x-wisentry-user": "evil", "x-wisentry-project": "evil", authorization: "Bearer x" } });
    const r = await handleProjectClass(forged, d(fetchFn));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual(view);
    const [url, init] = (fetchFn.mock.calls as unknown as Call[])[0]!;
    expect([url, init.method]).toEqual(["http://agents/projects/class", "GET"]);
    expect(init.headers).toMatchObject({ "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project", authorization: `Bearer ${config.token}` });
  });
  it("GET answers 502 when the upstream view fails validation", async () => {
    for (const b of [{ ...view, secret: "x" }, { ...view, widgets: ["nope"] }, { ...view, class: "b2x" }, null]) {
      expect((await handleProjectClass(req("GET"), up(200, b))).status).toBe(502);
    }
  });
  it("POST forwards a valid body and returns 202 with the inbox item", async () => {
    const fetchFn = vi.fn(async () => Response.json({ itemId }, { status: 202 }));
    const r = await handleProjectClass(req("POST", { class: "b2b" }), d(fetchFn));
    expect([r.status, await r.json()]).toEqual([202, { itemId }]);
    const [url, init] = (fetchFn.mock.calls as unknown as Call[])[0]!;
    expect([url, init.method, JSON.parse(init.body!)]).toEqual(["http://agents/projects/class", "POST", { class: "b2b" }]);
    expect(init.headers["content-type"]).toBe("application/json");
  });
  it("rejects a bad POST body with 400 before any upstream call", async () => {
    const fetchFn = vi.fn();
    for (const body of [{}, { class: "b2x" }, { class: "b2b", extra: 1 }, "not json", "[]", JSON.stringify({ class: "b2b", pad: "a".repeat(5000) })]) {
      expect((await handleProjectClass(req("POST", body), d(fetchFn))).status).toBe(400);
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("only GET and POST pass", async () => {
    const fetchFn = vi.fn();
    for (const m of ["PUT", "PATCH", "DELETE"]) expect((await handleProjectClass(req(m, {}), d(fetchFn))).status).toBe(404);
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("passes refusals, consent and bad request codes through", async () => {
    const post = req("POST", { class: "b2b" });
    for (const code of ["onboarding", "no_class", "same_class", "daily_limit"]) {
      const r = await handleProjectClass(post.clone(), up(409, { error: code }));
      expect([r.status, await r.json()]).toEqual([409, { error: code }]);
    }
    let r = await handleProjectClass(post.clone(), up(403, { error: "consent_required", version: "v1" }));
    expect([r.status, await r.json()]).toEqual([403, { error: "consent_required", version: "v1" }]);
    r = await handleProjectClass(post.clone(), up(400, { error: "invalid_request" }));
    expect([r.status, await r.json()]).toEqual([400, { error: "invalid_request" }]);
  });
  it("maps anything else to 502", async () => {
    const post = () => req("POST", { class: "b2b" });
    expect((await handleProjectClass(post(), up(409, { error: "other" }))).status).toBe(502);
    expect((await handleProjectClass(post(), up(202, { itemId: "x" }))).status).toBe(502);
    expect((await handleProjectClass(post(), up(200, { itemId }))).status).toBe(502);
    expect((await handleProjectClass(post(), up(403, { error: "Forbidden" }))).status).toBe(502);
    expect((await handleProjectClass(req("GET"), up(503, { error: "Unavailable" }))).status).toBe(502);
    expect((await handleProjectClass(req("GET"), d(vi.fn(async () => { throw new Error("down"); })))).status).toBe(502);
  });
  it("answers 503 without config and 429 when limited", async () => {
    expect((await handleProjectClass(req("GET"), { env: dev, config: null, limiter: noLimit })).status).toBe(503);
    expect((await handleProjectClass(req("GET"), d(vi.fn(), { limiter: { hit: () => false } }))).status).toBe(429);
  });
  it("logs status codes only, never the body or identity", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await handleProjectClass(req("POST", { class: "b2b" }), up(500, { error: "secret dev-project" }));
    const logged = err.mock.calls.flat().map(String).join(" ");
    expect(logged).not.toContain("dev-project");
    expect(logged).not.toContain("secret");
    err.mockRestore();
  });
});

describe("readClassView (server-side class check for the ask route)", () => {
  const session = { userId: "u1", projectId: "p1" };
  type Init = { method?: string; headers: Record<string, string>; signal?: AbortSignal };

  it("returns null with no fetch when there is no agents config", async () => {
    const fetchFn = vi.fn();
    expect(await readClassView(null, session, fetchFn as never)).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("sends the gateway identity headers and a timeout signal", async () => {
    const fetchFn = vi.fn(async () => Response.json(view));
    await readClassView(config, session, fetchFn as never);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, Init];
    expect(url).toBe("http://agents/projects/class");
    expect(init.method ?? "GET").toBe("GET");
    expect(init.headers).toEqual({ authorization: `Bearer ${config.token}`, "x-wisentry-user": "u1", "x-wisentry-project": "p1" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
  it("returns a valid view", async () => {
    expect(await readClassView(config, session, (async () => Response.json(view)) as never)).toEqual(view);
  });
  it("returns null on an extra key, a non-200 or a throw, and logs status codes only", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await readClassView(config, session, (async () => Response.json({ ...view, secret: "x" })) as never)).toBeNull();
    expect(await readClassView(config, session, (async () => Response.json({ error: "secret p1" }, { status: 502 })) as never)).toBeNull();
    expect(await readClassView(config, session, (async () => { throw new Error("down secret"); }) as never)).toBeNull();
    const logged = [...err.mock.calls, ...warn.mock.calls].flat().map(String).join(" ");
    expect(logged).not.toContain("secret");
    expect(logged).not.toContain("p1");
    err.mockRestore();
    warn.mockRestore();
  });
});
