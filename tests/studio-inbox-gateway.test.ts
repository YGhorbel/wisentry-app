import { describe, expect, it, vi } from "vitest";
import { handleStudio } from "@/server/agents/studio";

const config = { baseUrl: "http://agents", token: "t".repeat(32), timeoutMs: 1000 };
const dev = { DEPLOY_ENV: "development" };
const req = (method: string) => new Request("http://web/api/studio/inbox", { method });
const noLimit = { hit: () => true } as never;
const item = {
  id: "inb_abcdefghij0123456789", gate: "quote", detail: { calls: 6, usd: 0.04 }, actions: ["approve", "decline"], status: "open",
  runKind: "explore", runId: "run_1", createdAt: "2026-11-17T07:00:00.000Z", expiresAt: "2026-11-24T07:00:00.000Z",
};
const ok = (items: unknown[] = [item]) => vi.fn(async () => Response.json({ items }));

describe("studio gateway: inbox (UI6)", () => {
  it("is not available outside development", async () => {
    expect((await handleStudio(req("GET"), ["inbox"], { env: { DEPLOY_ENV: "production" }, config })).status).toBe(404);
  });
  it("forwards GET /inbox with the gateway's identity", async () => {
    const fetchFn = ok();
    const forged = new Request("http://web/api/studio/inbox", { headers: { "x-wisentry-user": "evil", "x-wisentry-project": "evil" } });
    const r = await handleStudio(forged, ["inbox"], { env: dev, config, fetchFn: fetchFn as never, limiter: noLimit });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ items: [item] });
    const [url, init] = (fetchFn.mock.calls as unknown as Array<[string, { method: string; headers: Record<string, string> }]>)[0]!;
    expect(url).toBe("http://agents/inbox");
    expect(init.method).toBe("GET");
    expect(init.headers["x-wisentry-user"]).toBe("dev-user");
    expect(init.headers["x-wisentry-project"]).toBe("dev-project");
  });
  it("is read-only: no write method and no decide path passes", async () => {
    const fetchFn = ok();
    const d = { env: dev, config, fetchFn: fetchFn as never, limiter: noLimit };
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) expect((await handleStudio(req(m), ["inbox"], d)).status).toBe(404);
    expect((await handleStudio(req("GET"), ["inbox", "inb_abcdefghij0123456789", "decide"], d)).status).toBe(404);
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("passes a day cap item (H20) through", async () => {
    const day = { ...item, gate: "day_cap", detail: { reason: "day_cap", raiseUsd: 1 }, actions: ["raise_limit", "wait"], runKind: "report", runId: "cap-day-2026-11-18" };
    const r = await handleStudio(req("GET"), ["inbox"], { env: dev, config, fetchFn: ok([day]) as never, limiter: noLimit });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ items: [day] });
  });
  it("answers 502 on a bad upstream body and leaks no stray field", async () => {
    const bad = vi.fn(async () => Response.json({ items: [{ ...item, gate: "nope" }] }));
    expect((await handleStudio(req("GET"), ["inbox"], { env: dev, config, fetchFn: bad as never, limiter: noLimit })).status).toBe(502);
    const stray = vi.fn(async () => Response.json({ items: [{ ...item, apiKey: "sk-LEAK" }] }));
    const r = await handleStudio(req("GET"), ["inbox"], { env: dev, config, fetchFn: stray as never, limiter: noLimit });
    expect(await r.text()).not.toContain("sk-LEAK");
  });
});
