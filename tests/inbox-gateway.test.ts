import { describe, expect, it, vi } from "vitest";
import { handleInbox } from "@/server/agents/inbox";

const config = { baseUrl: "http://agents", token: "t".repeat(32), timeoutMs: 1000 };
const dev = { DEPLOY_ENV: "development" };
const ID = "inb_abcdefghij0123456789";
const req = (method: string, body?: unknown, url = "http://localhost/api/inbox") => new Request(url, { method, headers: { origin: "http://localhost" }, body: body === undefined ? undefined : JSON.stringify(body) });
const ok = () => vi.fn(async () => Response.json({ items: [] }));
const noLimit = { hit: () => true } as never;

describe("inbox gateway", () => {
  it("is not available outside development", async () => {
    expect((await handleInbox(req("GET"), [], { env: { DEPLOY_ENV: "production" }, config })).status).toBe(404);
  });
  it("forwards the list with the gateway's identity and never the browser's", async () => {
    const fetchFn = ok();
    expect((await handleInbox(req("GET", undefined, "http://localhost/api/inbox?status=open"), [], { env: dev, config, fetchFn, limiter: noLimit })).status).toBe(200);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(url).toBe("http://agents/inbox?status=open");
    expect(init.headers["x-wisentry-user"]).toBe("dev-user");
    expect(init.headers["x-wisentry-project"]).toBe("dev-project");
  });
  it("only valid shapes pass: bad status, bad id, bad action, extra path and other methods stop here", async () => {
    const fetchFn = ok(); const d = { env: dev, config, fetchFn, limiter: noLimit };
    expect((await handleInbox(req("GET", undefined, "http://localhost/api/inbox?status=x"), [], d)).status).toBe(400);
    expect((await handleInbox(req("POST", { action: "approve" }), ["bad", "decide"], d)).status).toBe(404);
    expect((await handleInbox(req("POST", { action: "explode" }), [ID, "decide"], d)).status).toBe(400);
    expect((await handleInbox(req("POST", { action: "approve", projectId: "evil" }), [ID, "decide"], d)).status).toBe(400);
    expect((await handleInbox(req("DELETE"), [], d)).status).toBe(404);
    expect((await handleInbox(req("GET"), [ID, "decide", "x"], d)).status).toBe(404);
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("decides an item and starts an explore run", async () => {
    const fetchFn = vi.fn(async () => Response.json({ status: "approved" }));
    const d = { env: dev, config, fetchFn, limiter: noLimit };
    expect(await (await handleInbox(req("POST", { action: "approve" }), [ID, "decide"], d)).json()).toEqual({ status: "approved" });
    await handleInbox(req("POST"), ["explore"], d);
    expect((fetchFn.mock.calls[1] as unknown as [string])[0]).toBe("http://agents/insights/explore");
  });
  it("keeps a refusal's plain message and hides other upstream failures", async () => {
    const d = (f: ReturnType<typeof vi.fn>) => ({ env: dev, config, fetchFn: f as never, limiter: noLimit });
    const r = await handleInbox(req("POST", { action: "approve" }), [ID, "decide"], d(vi.fn(async () => Response.json({ error: "Already decided" }, { status: 409 }))));
    expect(r.status).toBe(409); expect(await r.json()).toEqual({ error: "Already decided" });
    const bad = await handleInbox(req("GET"), [], d(vi.fn(async () => new Response("stack trace", { status: 500 }))));
    expect(bad.status).toBe(502); expect(JSON.stringify(await bad.json())).not.toContain("stack");
  });
});
