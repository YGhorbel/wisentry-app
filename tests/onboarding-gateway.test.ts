import { describe, expect, it } from "vitest";
import { handleEdit, handleState, handleTurn, type OnboardingGatewayDeps } from "@/server/agents/onboarding";
import { createRateLimiter } from "@/server/agents/rate-limit";

const cfg = { baseUrl: "http://agents:4111", token: "t".repeat(32), timeoutMs: 1000 };
const DEV = { DEPLOY_ENV: "development" };
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/onboarding/turn", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

function setup(over: Partial<OnboardingGatewayDeps> = {}, upstream?: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const seen: { url: string; init: RequestInit }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => { seen.push({ url, init }); return upstream ? upstream(url, init) : new Response("data: {}\n\n", { status: 200, headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1", "set-cookie": "leak=1" } }); }) as typeof fetch;
  return { seen, deps: { env: DEV, config: cfg, fetchFn, ...over } as OnboardingGatewayDeps };
}

describe("onboarding gateway", () => {
  it("does not exist outside development (no auth yet, D3)", async () => {
    for (const env of [{}, { DEPLOY_ENV: "production" }, { NODE_ENV: "production" }]) {
      const { deps, seen } = setup({ env });
      expect((await handleTurn(post({ message: "hi" }), deps)).status).toBe(404);
      expect((await handleState(new Request("http://localhost/api/onboarding/state"), deps)).status).toBe(404);
      expect((await handleEdit(post({ edit: { field: "audience", value: "x" } }), deps)).status).toBe(404);
      expect(seen).toHaveLength(0);
    }
  });

  it("sets identity itself and drops everything the browser sent", async () => {
    const { deps, seen } = setup();
    const res = await handleTurn(post({ message: "hello" }, { "x-wisentry-user": "attacker", "x-wisentry-project": "victim", authorization: "Bearer stolen", cookie: "s=1" }), deps);
    expect(res.status).toBe(200);
    const h = new Headers(seen[0].init.headers);
    expect(h.get("x-wisentry-user")).toBe("dev-user");
    expect(h.get("x-wisentry-project")).toBe("dev-project");
    expect(h.get("authorization")).toBe(`Bearer ${cfg.token}`);
    expect(h.get("cookie")).toBeNull();
    expect(seen[0].url).toBe("http://agents:4111/onboarding/turn");
  });

  it("streams the body through and passes only the stream headers", async () => {
    const { deps } = setup();
    const res = await handleTurn(post({ message: "hello" }), deps);
    expect(await res.text()).toBe("data: {}\n\n");
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    expect(res.headers.get("x-vercel-ai-ui-message-stream")).toBe("v1");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("rejects ids in the body, unknown shapes, bad JSON and oversized bodies without calling upstream", async () => {
    const { deps, seen } = setup();
    for (const body of [{ message: "hi", userId: "x" }, { message: "hi", threadId: "x" }, { message: "" }, { message: "x".repeat(2001) }, { edit: { field: "status", value: "x" } }, { message: "hi", continue: true }, "not json", { action: "delete" }]) {
      expect((await handleTurn(post(body), deps)).status).toBe(400);
    }
    expect((await handleTurn(post({ message: "hi" }, { "content-length": "999999" }), deps)).status).toBe(400);
    expect(seen).toHaveLength(0);
  });

  it("accepts the four turn shapes", async () => {
    const { deps } = setup();
    for (const body of [{ message: "hi" }, { continue: true }, { action: "skip" }, { edit: { field: "countries", value: ["France"] } }]) expect((await handleTurn(post(body), deps)).status).toBe(200);
  });

  it("C4: passes a confirm_class turn with a known class only", async () => {
    const { deps, seen } = setup();
    expect((await handleTurn(post({ action: "confirm_class", class: "b2b" }), deps)).status).toBe(200);
    expect(JSON.parse(String(seen[0].init.body))).toEqual({ action: "confirm_class", class: "b2b" });
    for (const body of [{ action: "confirm_class" }, { action: "confirm_class", class: "enterprise" }, { action: "skip", class: "b2b" }, { action: "confirm_class", class: "b2c", projectId: "x" }]) {
      expect((await handleTurn(post(body), deps)).status).toBe(400);
    }
    expect(seen).toHaveLength(1);
  });

  it("maps upstream failures to generic answers and never echoes upstream text", async () => {
    const down = setup({}, () => new Response("secret stack trace jo@acme.io", { status: 500 }));
    const r = await handleTurn(post({ message: "hi" }), down.deps);
    expect(r.status).toBe(502);
    expect(await r.text()).not.toMatch(/secret|acme/);
    const busy = setup({}, () => new Response("x", { status: 409 }));
    expect((await handleTurn(post({ message: "hi" }), busy.deps)).status).toBe(409);
    const boom = setup({}, () => { throw new Error("connect ECONNREFUSED 10.0.0.1"); });
    const b = await handleTurn(post({ message: "hi" }), boom.deps);
    expect(b.status).toBe(502);
    expect(await b.text()).not.toMatch(/ECONNREFUSED|10\.0/);
  });

  it("passes an upstream 403 consent_required through as a typed 403, not 502 (A1)", async () => {
    const { deps } = setup({}, () => Response.json({ error: "consent_required", version: "2026-11-16" }, { status: 403 }));
    const res = await handleTurn(post({ message: "hi" }), deps);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "consent_required", version: "2026-11-16" });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("drops a version that is not a short plain string, and keeps other 403s generic", async () => {
    const odd = setup({}, () => Response.json({ error: "consent_required", version: "x".repeat(200) }, { status: 403 }));
    const r = await handleTurn(post({ message: "hi" }), odd.deps);
    expect([r.status, await r.json()]).toEqual([403, { error: "consent_required" }]);
    for (const body of [{ error: "Forbidden" }, "not json jo@acme.io"]) {
      const other = setup({}, () => (typeof body === "string" ? new Response(body, { status: 403 }) : Response.json(body, { status: 403 })));
      const o = await handleTurn(post({ message: "hi" }), other.deps);
      expect(o.status).toBe(502);
      expect(await o.text()).not.toMatch(/Forbidden|acme/);
    }
  });

  it("is not configured without the agents URL and token", async () => {
    expect((await handleTurn(post({ message: "hi" }), { env: DEV, config: null })).status).toBe(503);
  });

  it("rate limits per founder and address", async () => {
    const { deps } = setup({ turnLimiter: createRateLimiter({ max: 2, windowMs: 60_000 }) });
    expect((await handleTurn(post({ message: "a" }), deps)).status).toBe(200);
    expect((await handleTurn(post({ message: "b" }), deps)).status).toBe(200);
    expect((await handleTurn(post({ message: "c" }), deps)).status).toBe(429);
  });

  it("a hanging model cannot hold the connection past the ceiling", async () => {
    const { deps } = setup({ turnTimeoutMs: 50 }, (_u, init) => new Promise((_res, rej) => (init.signal as AbortSignal).addEventListener("abort", () => rej(new DOMException("x", "AbortError")))));
    expect((await handleTurn(post({ message: "hi" }), deps)).status).toBe(502);
  });

  it("state and edit forward with the right method and path", async () => {
    const { deps, seen } = setup({}, () => new Response('{"ok":true}', { status: 200, headers: { "content-type": "application/json" } }));
    await handleState(new Request("http://localhost/api/onboarding/state"), deps);
    await handleEdit(post({ edit: { field: "audience", value: "students" } }), deps);
    expect(seen.map((s) => [s.init.method, s.url])).toEqual([["GET", "http://agents:4111/onboarding/state"], ["POST", "http://agents:4111/onboarding/edit"]]);
    expect(seen[0].init.body).toBeUndefined();
  });
});
