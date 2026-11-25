import { describe, expect, it, vi } from "vitest";
import { handleConsent } from "@/server/agents/consent";
import { handleReport } from "@/server/agents/report";

const config = { baseUrl: "http://agents", token: "t".repeat(32), timeoutMs: 1000 };
const dev = { DEPLOY_ENV: "development" };
const req = (method: string, body?: unknown) => new Request("http://localhost/api/consent", { method, headers: { origin: "http://localhost" }, body: body === undefined ? undefined : JSON.stringify(body) });

describe("consent gateway", () => {
  it("is not available outside development", async () => {
    expect((await handleConsent(req("GET"), { env: { DEPLOY_ENV: "production" }, config })).status).toBe(404);
  });
  it("sets identity itself and forwards GET, POST and DELETE", async () => {
    const fetchFn = vi.fn(async () => Response.json({ accepted: true }));
    for (const [m, b] of [["GET", undefined], ["POST", { version: "2026-11-16" }], ["DELETE", undefined]] as const) {
      expect((await handleConsent(req(m, b), { env: dev, config, fetchFn })).status).toBe(200);
    }
    const [url, init] = fetchFn.mock.calls[1] as unknown as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe("http://agents/consent");
    expect(init.headers["x-wisentry-user"]).toBe("dev-user");
    expect(init.headers["x-wisentry-project"]).toBeUndefined();
  });
  it("rejects a malformed body and an unknown method before any call", async () => {
    const fetchFn = vi.fn();
    expect((await handleConsent(req("POST", { version: 5 }), { env: dev, config, fetchFn })).status).toBe(400);
    expect((await handleConsent(req("PUT"), { env: dev, config, fetchFn })).status).toBe(404);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("report gateway passes the new refusals through", () => {
  const start = () => new Request("http://localhost/api/report", { method: "POST", headers: { origin: "http://localhost" }, body: JSON.stringify({ insightRunIds: ["irun_abcdefghij0123456789"] }) });
  it("409 monthly limit keeps its plain message", async () => {
    const fetchFn = vi.fn(async () => Response.json({ error: "monthly_cap", message: "This project reached its $5.00 monthly limit." }, { status: 409 }));
    const res = await handleReport(start(), [], { env: dev, config, fetchFn });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "monthly_cap", message: "This project reached its $5.00 monthly limit." });
  });
  it("403 consent_required is passed on", async () => {
    const fetchFn = vi.fn(async () => Response.json({ error: "consent_required", version: "2026-11-16" }, { status: 403 }));
    const res = await handleReport(start(), [], { env: dev, config, fetchFn });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "consent_required", version: "2026-11-16" });
  });
});
