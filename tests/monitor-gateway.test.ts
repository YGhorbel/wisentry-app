import { describe, expect, it, vi } from "vitest";
import { handleMonitor } from "@/server/agents/monitor";

const config = { baseUrl: "http://agents", token: "t".repeat(32), timeoutMs: 1000 };
const dev = { DEPLOY_ENV: "development" };
const req = (method: string, url = "http://localhost/api/monitor/themes") => new Request(url, { method, headers: { origin: "http://localhost" } });
const noLimit = { hit: () => true } as never;
const ok = () => vi.fn(async () => Response.json({ themes: [] }));

describe("monitor gateway", () => {
  it("is not available outside development", async () => {
    expect((await handleMonitor(req("GET"), ["themes"], { env: { DEPLOY_ENV: "production" }, config })).status).toBe(404);
  });
  it("forwards themes and alerts with the gateway's identity, never the browser's", async () => {
    const fetchFn = ok(); const d = { env: dev, config, fetchFn, limiter: noLimit };
    expect((await handleMonitor(req("GET"), ["themes"], d)).status).toBe(200);
    await handleMonitor(req("GET", "http://localhost/api/monitor/alerts?status=routed&limit=20"), ["alerts"], d);
    const calls = fetchFn.mock.calls as unknown as Array<[string, { headers: Record<string, string> }]>;
    expect(calls[0]![0]).toBe("http://agents/monitor/themes");
    expect(calls[1]![0]).toBe("http://agents/monitor/alerts?status=routed&limit=20");
    expect(calls[0]![1].headers["x-wisentry-user"]).toBe("dev-user");
    expect(calls[0]![1].headers["x-wisentry-project"]).toBe("dev-project");
  });
  it("forwards the Listener mentions read, with a checked limit only", async () => {
    const fetchFn = ok(); const d = { env: dev, config, fetchFn, limiter: noLimit };
    expect((await handleMonitor(req("GET", "http://localhost/api/monitor/mentions?limit=20&x=1"), ["mentions"], d)).status).toBe(200);
    expect((await handleMonitor(req("GET", "http://localhost/api/monitor/mentions"), ["mentions"], d)).status).toBe(200);
    const calls = fetchFn.mock.calls as unknown as Array<[string, { method: string }]>;
    expect(calls.map((c) => c[0])).toEqual(["http://agents/monitor/mentions?limit=20", "http://agents/monitor/mentions"]);
    expect(calls[0]![1].method).toBe("GET");
    expect((await handleMonitor(req("GET", "http://localhost/api/monitor/mentions?limit=-1"), ["mentions"], d)).status).toBe(400);
    expect((await handleMonitor(req("POST", "http://localhost/api/monitor/mentions"), ["mentions"], d)).status).toBe(404);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
  it("only valid shapes pass", async () => {
    const fetchFn = ok(); const d = { env: dev, config, fetchFn, limiter: noLimit };
    expect((await handleMonitor(req("GET", "http://localhost/api/monitor/alerts?status=x"), ["alerts"], d)).status).toBe(400);
    expect((await handleMonitor(req("GET", "http://localhost/api/monitor/alerts?limit=abc"), ["alerts"], d)).status).toBe(400);
    expect((await handleMonitor(req("GET"), ["themes", "x"], d)).status).toBe(404);
    expect((await handleMonitor(req("DELETE"), ["themes"], d)).status).toBe(404);
    expect((await handleMonitor(req("POST"), ["themes"], d)).status).toBe(404);
    expect((await handleMonitor(req("GET"), ["run"], d)).status).toBe(404);
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("starts a manual run", async () => {
    const fetchFn = vi.fn(async () => Response.json({ status: "done" }, { status: 202 }));
    const r = await handleMonitor(req("POST", "http://localhost/api/monitor/run"), ["run"], { env: dev, config, fetchFn, limiter: noLimit });
    expect(r.status).toBe(202);
    expect((fetchFn.mock.calls[0] as unknown as [string, { method: string }])[1].method).toBe("POST");
  });
  it("keeps a refusal's plain message and hides other upstream failures", async () => {
    const d = (res: Response) => ({ env: dev, config, fetchFn: vi.fn(async () => res), limiter: noLimit });
    const r403 = await handleMonitor(req("POST", "http://localhost/api/monitor/run"), ["run"], d(Response.json({ error: "consent_required", message: "Accept the terms first." }, { status: 403 })));
    expect(r403.status).toBe(403);
    expect(await r403.json()).toMatchObject({ error: "consent_required", message: "Accept the terms first." });
    expect((await handleMonitor(req("GET"), ["themes"], d(new Response("boom", { status: 500 })))).status).toBe(502);
  });
  it("answers 503 when the agents server is not configured and 429 when the limiter says stop", async () => {
    expect((await handleMonitor(req("GET"), ["themes"], { env: dev, config: null, limiter: noLimit })).status).toBe(503);
    expect((await handleMonitor(req("GET"), ["themes"], { env: dev, config, fetchFn: ok(), limiter: { hit: () => false } as never })).status).toBe(429);
  });
});
