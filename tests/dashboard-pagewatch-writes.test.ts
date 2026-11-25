import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createRateLimiter } from "@/server/agents/rate-limit";
import { runAction, type ActionDeps } from "@/server/dashboard/settings-core";

const LIVE = { DASHBOARD_SOURCE: "live", DEPLOY_ENV: "development", AGENTS_URL: "http://agents.local:4111", MASTRA_INTERNAL_TOKEN: "t".repeat(32) };
const SESSION = { userId: "dev-user", projectId: "dev-project" };
const ENT = "ent_abcdefghij0123456789";
const PW = "pw_abcdefghij0123456789";
const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

function deps(reply: () => Response, over: Partial<ActionDeps> = {}) {
  const fetchFn = vi.fn(async () => reply());
  const invalidate = vi.fn();
  const d: ActionDeps = { env: LIVE, getSession: () => SESSION, limiter: createRateLimiter({ max: 20, windowMs: 60_000 }), invalidate, fetchFn: fetchFn as unknown as typeof fetch, ...over };
  return { d, fetchFn, invalidate };
}

describe("page watch writes", () => {
  it("adds a watch with POST /page-watches and expires the project cache", async () => {
    const { d, fetchFn, invalidate } = deps(() => res(201, { watch: { id: PW } }));
    expect(await runAction(d, { type: "addWatch", entityId: ENT, url: " https://rival.example.com/pricing " })).toEqual({ ok: true });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://agents.local:4111/page-watches");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ entityId: ENT, url: "https://rival.example.com/pricing" });
    expect(invalidate).toHaveBeenCalledWith("dash:dev-project");
  });

  it("removes a watch with DELETE /page-watches/:id", async () => {
    const { d, fetchFn, invalidate } = deps(() => res(200, { removed: true }));
    expect(await runAction(d, { type: "removeWatch", id: PW })).toEqual({ ok: true });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`http://agents.local:4111/page-watches/${PW}`);
    expect(init.method).toBe("DELETE");
    expect(init.body).toBeUndefined();
    expect(invalidate).toHaveBeenCalledOnce();
  });

  it.each([
    ["an id of the wrong kind", { type: "removeWatch", id: ENT }],
    ["a path in the id", { type: "removeWatch", id: "pw_../x" }],
    ["an empty url", { type: "addWatch", entityId: ENT, url: "  " }],
    ["a javascript url", { type: "addWatch", entityId: ENT, url: "javascript:alert(1)" }],
    ["an ftp url", { type: "addWatch", entityId: ENT, url: "ftp://rival.example.com/a" }],
    ["text that is not a url", { type: "addWatch", entityId: ENT, url: "not a url" }],
    ["a bad entity id", { type: "addWatch", entityId: "x", url: "https://rival.example.com/a" }],
    ["an extra key", { type: "addWatch", entityId: ENT, url: "https://rival.example.com/a", projectId: "other" }],
  ])("rejects %s before any call", async (_n, input) => {
    const { d, fetchFn, invalidate } = deps(() => res(200, {}));
    expect(await runAction(d, input)).toEqual({ ok: false, code: "invalid" });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("passes the agents 409 duplicate and watch_cap errors through, without expiring the cache", async () => {
    for (const error of ["duplicate", "watch_cap"]) {
      const { d, invalidate } = deps(() => res(409, { error }));
      expect(await runAction(d, { type: "addWatch", entityId: ENT, url: "https://rival.example.com/a" })).toEqual({ ok: false, code: "rejected", error });
      expect(invalidate).not.toHaveBeenCalled();
    }
  });

  it("passes the agents 422 url error through", async () => {
    const { d } = deps(() => res(422, { error: "https_only" }));
    expect(await runAction(d, { type: "addWatch", entityId: ENT, url: "http://rival.example.com/a" })).toEqual({ ok: false, code: "rejected", error: "https_only" });
  });

  it("maps agents 404 on remove to rejected", async () => {
    const { d } = deps(() => res(404, { error: "Not found" }));
    expect(await runAction(d, { type: "removeWatch", id: PW })).toMatchObject({ ok: false, code: "rejected" });
  });

  it("answers rate_limited after 20 writes a minute", async () => {
    const { d, fetchFn } = deps(() => res(200, {}), { limiter: createRateLimiter({ max: 1, windowMs: 60_000 }) });
    await runAction(d, { type: "removeWatch", id: PW });
    expect(await runAction(d, { type: "removeWatch", id: PW })).toEqual({ ok: false, code: "rate_limited" });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("answers unavailable on an upstream 5xx and does not expire the cache", async () => {
    const { d, invalidate } = deps(() => res(503, { error: "Unavailable" }));
    expect(await runAction(d, { type: "addWatch", entityId: ENT, url: "https://rival.example.com/a" })).toEqual({ ok: false, code: "unavailable" });
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("does nothing in sample mode", async () => {
    const { d, fetchFn } = deps(() => res(200, {}), { env: {} });
    expect(await runAction(d, { type: "removeWatch", id: PW })).toEqual({ ok: false, code: "sample" });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
