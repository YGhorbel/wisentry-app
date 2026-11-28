// H13: gateway kind `memory` (GET /api/studio/memory -> agents GET /studio/memory, H12). Fakes only: no network, no model.
import { describe, expect, it, vi } from "vitest";
import { handleStudio } from "@/server/agents/studio";

const config = { baseUrl: "http://agents", token: "t".repeat(32), timeoutMs: 1000 };
const dev = { DEPLOY_ENV: "development" };
const noLimit = { hit: () => true } as never;
const req = (m = "GET", url = "http://web/api/studio/memory") => new Request(url, { method: m });
const d = (f: unknown, extra: object = {}) => ({ env: dev, config, fetchFn: f as typeof fetch, limiter: noLimit, ...extra });
const up = (body: unknown, status = 200) => vi.fn(async () => Response.json(body, { status }));
const calls = (f: ReturnType<typeof vi.fn>) => f.mock.calls as unknown as Array<[string, { method: string; headers: Record<string, string> }]>;

const AT = "2026-11-18T09:00:00.000Z";
const rows = [
  { source: "inbox", id: `inb_${"a".repeat(20)}`, at: AT, gate: "quote", status: "approved" },
  { source: "report_feedback", id: "12", at: AT, reportId: `rpt_${"b".repeat(20)}`, sectionId: "audience", value: "down", reason: "unclear" },
  { source: "brief", id: "7", at: AT, version: 3, createdBy: "user" },
];

describe("studio gateway, memory kind (H13)", () => {
  it("forwards GET /studio/memory with the gateway's identity and returns the rows", async () => {
    const f = up({ rows });
    const forged = new Request("http://web/api/studio/memory?limit=500", { headers: { "x-wisentry-project": "evil", authorization: "Bearer x" } });
    const r = await handleStudio(forged, ["memory"], d(f));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual({ rows });
    const [url, init] = calls(f)[0]!;
    expect(url).toBe("http://agents/studio/memory");
    expect(init.method).toBe("GET");
    expect(init.headers["x-wisentry-user"]).toBe("dev-user");
    expect(init.headers["x-wisentry-project"]).toBe("dev-project");
    expect(init.headers.authorization).toBe(`Bearer ${config.token}`);
  });

  it("is GET only, one segment, dev only, with no fetch otherwise", async () => {
    const f = up({ rows });
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) expect((await handleStudio(req(m), ["memory"], d(f))).status).toBe(404);
    expect((await handleStudio(req(), ["memory", "x"], d(f))).status).toBe(404);
    expect((await handleStudio(req(), ["memory"], d(f, { env: { DEPLOY_ENV: "production" } }))).status).toBe(404);
    expect((await handleStudio(req(), ["memory"], d(f, { env: {} }))).status).toBe(404);
    expect(f).not.toHaveBeenCalled();
  });

  it("answers 503 without config and 429 when limited", async () => {
    expect((await handleStudio(req(), ["memory"], { env: dev, config: null, limiter: noLimit })).status).toBe(503);
    expect((await handleStudio(req(), ["memory"], d(up({ rows }), { limiter: { hit: () => false } }))).status).toBe(429);
  });

  it("passes an upstream 403 on as 403, with a fixed body", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await handleStudio(req(), ["memory"], d(up({ error: "Forbidden", hint: "DEPLOY_ENV /etc/x" }, 403)));
    expect(r.status).toBe(403);
    expect(await r.json()).toEqual({ error: "Not available" });
    spy.mockRestore();
  });

  it("answers 503 on an upstream 503, 500 or 400, a bad body or a thrown fetch", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const bad = [
      up({ error: "Unavailable" }, 503),
      up({}, 500),
      up({ error: "Bad request" }, 400),
      up({ rows: [{ ...rows[0], detail: { note: "founder text" } }] }),
      up({ rows: [{ ...rows[2], content: "idea text" }] }),
      up({ rows: [{ ...rows[0], gate: "free_text" }] }),
      up({ rows: Array.from({ length: 51 }, () => rows[2]) }),
      up({ rows, extra: 1 }),
      vi.fn(async () => { throw new Error("LINKUP_API_KEY /home/x/key.json"); }),
    ];
    const bodies: string[] = [];
    for (const f of bad) {
      const r = await handleStudio(req(), ["memory"], d(f));
      expect(r.status).toBe(503);
      bodies.push(await r.text());
    }
    const all = bodies.join("\n") + JSON.stringify(spy.mock.calls);
    for (const s of ["founder text", "idea text", "LINKUP_API_KEY", "/home", config.token, "http://agents"]) expect(all).not.toContain(s);
    spy.mockRestore();
  });
});
