import { describe, expect, it, vi } from "vitest";
import { handleStudio } from "@/server/agents/studio";

const config = { baseUrl: "http://agents", token: "t".repeat(32), timeoutMs: 1000 };
const dev = { DEPLOY_ENV: "development" };
const req = (method: string, url = "http://web/api/studio/schedules") => new Request(url, { method });
const noLimit = { hit: () => true } as never;
const sched = { job: "listener", kind: "system", label: "Listener", status: "on", nextRunAt: null };
const plug = { id: "gsc", name: "Search Console", description: "Search data", status: "not_configured" };
const ok = (rows: unknown[] = [sched]) => vi.fn(async () => Response.json({ rows }));

describe("studio gateway", () => {
  it("is not available outside development", async () => {
    expect((await handleStudio(req("GET"), ["schedules"], { env: { DEPLOY_ENV: "production" }, config })).status).toBe(404);
  });
  it("forwards schedules and plugins with the gateway's identity, never the browser's", async () => {
    const fetchFn = vi.fn(async (u: string) => Response.json({ rows: String(u).endsWith("plugins") ? [plug] : [sched] }));
    const d = { env: dev, config, fetchFn: fetchFn as never, limiter: noLimit };
    const forged = new Request("http://web/api/studio/schedules", { headers: { "x-wisentry-user": "evil", "x-wisentry-project": "evil", authorization: "Bearer x" } });
    const r = await handleStudio(forged, ["schedules"], d);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ rows: [sched] });
    expect((await handleStudio(req("GET", "http://web/api/studio/plugins"), ["plugins"], d)).status).toBe(200);
    const calls = fetchFn.mock.calls as unknown as Array<[string, { method: string; headers: Record<string, string> }]>;
    expect(calls[0]![0]).toBe("http://agents/studio/schedules");
    expect(calls[1]![0]).toBe("http://agents/studio/plugins");
    expect(calls[0]![1].headers["x-wisentry-user"]).toBe("dev-user");
    expect(calls[0]![1].headers["x-wisentry-project"]).toBe("dev-project");
    expect(calls[0]![1].headers.authorization).toBe(`Bearer ${config.token}`);
  });
  it("only GET schedules and GET plugins pass", async () => {
    const fetchFn = ok(); const d = { env: dev, config, fetchFn, limiter: noLimit };
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) expect((await handleStudio(req(m), ["schedules"], d)).status).toBe(404);
    expect((await handleStudio(req("GET"), ["schedules", "x"], d)).status).toBe(404);
    expect((await handleStudio(req("GET"), ["library"], d)).status).toBe(404);
    expect((await handleStudio(req("GET"), [], d)).status).toBe(404);
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("answers 503 without config and 429 when limited", async () => {
    expect((await handleStudio(req("GET"), ["schedules"], { env: dev, config: null, limiter: noLimit })).status).toBe(503);
    expect((await handleStudio(req("GET"), ["schedules"], { env: dev, config, fetchFn: ok(), limiter: { hit: () => false } as never })).status).toBe(429);
  });
  it("returns 502 when the upstream body fails validation or the call fails", async () => {
    const d = (f: unknown) => ({ env: dev, config, fetchFn: f as typeof fetch, limiter: noLimit });
    expect((await handleStudio(req("GET"), ["schedules"], d(ok([{ ...sched, job: "nope" }])))).status).toBe(502);
    expect((await handleStudio(req("GET"), ["plugins"], d(ok([{ ...plug, status: "maybe" }])))).status).toBe(502);
    expect((await handleStudio(req("GET"), ["schedules"], d(vi.fn(async () => Response.json({}, { status: 500 }))))).status).toBe(502);
    expect((await handleStudio(req("GET"), ["schedules"], d(vi.fn(async () => { throw new Error("secret-path /etc/x"); })))).status).toBe(502);
  });
  it("leaks no key, path or env name in any response", async () => {
    const bad = { rows: [{ ...sched, apiKey: "sk-LEAK", path: "/etc/secret", env: "LINKUP_API_KEY" }] };
    const fails = [
      () => new Response(JSON.stringify({ rows: [{ ...sched, job: "sk-LEAK" }, bad] }), { status: 200 }),
      () => new Response("LINKUP_API_KEY /home/x/key.json", { status: 500 }),
      () => Response.json({ rows: [{ ...plug, status: "LINKUP_API_KEY /home/x" }] }),
    ];
    const bodies: string[] = [];
    for (const [i, mk] of fails.entries()) {
      const r = await handleStudio(req("GET"), [i === 2 ? "plugins" : "schedules"], { env: dev, config, fetchFn: vi.fn(async () => mk()) as never, limiter: noLimit });
      bodies.push(await r.text());
    }
    const thrown = await handleStudio(req("GET"), ["schedules"], { env: dev, config, fetchFn: vi.fn(async () => { throw new Error("LINKUP_API_KEY /home/x/key.json"); }) as never, limiter: noLimit });
    bodies.push(await thrown.text());
    const all = bodies.join("\n");
    for (const s of ["sk-LEAK", "/etc", "/home", "LINKUP_API_KEY", config.token, "http://agents"]) expect(all).not.toContain(s);
  });
});
