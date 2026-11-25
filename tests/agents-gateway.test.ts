import { describe, expect, it } from "vitest";
import { getSession } from "@/server/agents/session";
import { callHello, type AgentsClientConfig } from "@/server/agents/client";
import { handleHello } from "@/server/agents/hello";

const cfg: AgentsClientConfig = { baseUrl: "http://agents:4111", token: "t".repeat(32), timeoutMs: 1000 };
const post = (body: unknown) =>
  new Request("http://localhost/api/agents/hello", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost" }, body: JSON.stringify(body) });

describe("getSession", () => {
  it("returns the fixed dev session outside production", () => {
    expect(getSession({ DEPLOY_ENV: "development" })).toEqual({ userId: "dev-user", projectId: "dev-project" });
    expect(getSession({ NODE_ENV: "development" })).toEqual({ userId: "dev-user", projectId: "dev-project" });
  });
  it("takes a throwaway project id from DEV_PROJECT_ID, ignores malformed ones, and never outside development", () => {
    expect(getSession({ DEPLOY_ENV: "development", DEV_PROJECT_ID: "ui-check-1" }).projectId).toBe("ui-check-1");
    for (const bad of ["", "A", "x y", "../x", "a".repeat(41)]) expect(getSession({ DEPLOY_ENV: "development", DEV_PROJECT_ID: bad }).projectId).toBe("dev-project");
    expect(() => getSession({ DEPLOY_ENV: "production", DEV_PROJECT_ID: "ui-check-1" })).toThrow();
  });
  it("refuses everything except development (auth is undecided, D3)", () => {
    for (const env of [{}, { DEPLOY_ENV: "production" }, { DEPLOY_ENV: "prod" }, { NODE_ENV: "production" }, { DEPLOY_ENV: "Development " }]) {
      expect(() => getSession(env)).toThrow(/DEPLOY_ENV=development/);
    }
  });
});

describe("callHello", () => {
  it("sends bearer token, trusted user header and the thread, and returns the text", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const fetchFn = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ text: "Hi!" }), { status: 200 });
    }) as typeof fetch;
    const out = await callHello(cfg, { userId: "u1", threadId: "th-1", message: "hello" }, fetchFn);
    expect(out).toEqual({ text: "Hi!" });
    expect(seen!.url).toBe("http://agents:4111/api/agents/hello/generate");
    const h = new Headers(seen!.init.headers);
    expect(h.get("authorization")).toBe(`Bearer ${cfg.token}`);
    expect(h.get("x-wisentry-user")).toBe("u1");
    expect(JSON.parse(seen!.init.body as string)).toMatchObject({ memory: { thread: "th-1" } });
  });
  it("survives a slow first call (cold database) inside the timeout", async () => {
    let n = 0;
    const fetchFn = (async () => {
      if (n++ === 0) await new Promise((r) => setTimeout(r, 250));
      return new Response(JSON.stringify({ text: "late but fine" }), { status: 200 });
    }) as unknown as typeof fetch;
    await expect(callHello({ ...cfg, timeoutMs: 1500 }, { userId: "u1", threadId: "t", message: "hi" }, fetchFn)).resolves.toEqual({ text: "late but fine" });
  });
  it("times out with a clear error instead of hanging", async () => {
    const fetchFn = ((_u: string, init: RequestInit) =>
      new Promise((_r, rej) => init.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))))) as unknown as typeof fetch;
    await expect(callHello({ ...cfg, timeoutMs: 50 }, { userId: "u", threadId: "t", message: "x" }, fetchFn)).rejects.toThrow(/timed out/);
  });
  it("does not leak the body when the reply is not JSON", async () => {
    const fetchFn = (async () => new Response("private idea text", { status: 200 })) as unknown as typeof fetch;
    const err = await callHello(cfg, { userId: "u", threadId: "t", message: "x" }, fetchFn).catch((e) => e);
    expect(String(err)).toMatch(/invalid JSON/);
    expect(String(err)).not.toContain("private");
  });
  it("throws on a non-200 without leaking the body", async () => {
    const fetchFn = (async () => new Response("secret internal detail", { status: 500 })) as unknown as typeof fetch;
    const err = await callHello(cfg, { userId: "u", threadId: "t", message: "x" }, fetchFn).catch((e) => e);
    expect(String(err)).toMatch(/500/);
    expect(String(err)).not.toContain("secret");
  });
});

describe("handleHello", () => {
  const deps = (reply = "Hi!") => ({
    env: { DEPLOY_ENV: "development" } as Record<string, string | undefined>,
    config: cfg,
    fetchFn: (async () => new Response(JSON.stringify({ text: reply }), { status: 200 })) as unknown as typeof fetch,
  });
  it("returns text and a thread id", async () => {
    const res = await handleHello(post({ message: "hello" }), deps());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.text).toBe("Hi!");
    expect(body.threadId).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });
  it("rejects bad input with 400", async () => {
    for (const b of [{}, { message: "" }, { message: "x".repeat(2001) }, { message: "ok", threadId: "bad id!" }]) {
      expect((await handleHello(post(b), deps())).status).toBe(400);
    }
    const notJson = new Request("http://localhost/x", { method: "POST", headers: { origin: "http://localhost" }, body: "nope" });
    expect((await handleHello(notJson, deps())).status).toBe(400);
  });
  it("returns 502 with a generic message when the agents server fails", async () => {
    const d = deps();
    d.fetchFn = (async () => new Response("boom", { status: 500 })) as unknown as typeof fetch;
    const res = await handleHello(post({ message: "hello" }), d);
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain("boom");
  });
  it("returns 503 when the gateway is not configured", async () => {
    const res = await handleHello(post({ message: "hello" }), { ...deps(), config: null });
    expect(res.status).toBe(503);
  });
});
