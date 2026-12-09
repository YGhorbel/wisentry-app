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

  describe("page-watches count (UI10-L)", () => {
    const watch = (n: number, extra: object = {}) => ({ id: `w${n}`, entityId: `e${n}`, url: `https://secret-${n}.example/pricing`, status: "active", ...extra });
    const up = (watches: unknown[]) => vi.fn(async () => Response.json({ watches }));
    const d = (f: unknown) => ({ env: dev, config, fetchFn: f as typeof fetch, limiter: noLimit });
    it("returns the count only, never a URL or id, and sends a GET", async () => {
      const f = up([watch(1), watch(2, { lastCheckedAt: "2026-11-17T08:00:00.000Z", truncated: false }), watch(3, { status: "paused" })]);
      const r = await handleStudio(req("GET", "http://web/api/studio/page-watches"), ["page-watches"], d(f));
      expect(r.status).toBe(200);
      const text = await r.text();
      expect(JSON.parse(text)).toEqual({ count: 3 });
      expect(text).not.toMatch(/secret|example|w1|e1/);
      const call = (f.mock.calls as unknown as Array<[string, { method: string }]>)[0]!;
      expect(call[0]).toBe("http://agents/page-watches");
      expect(call[1].method).toBe("GET");
    });
    it("counts zero for an empty list", async () => {
      const r = await handleStudio(req("GET"), ["page-watches"], d(up([])));
      expect(await r.json()).toEqual({ count: 0 });
    });
    it("refuses writes, honours the gate, 503 and 429", async () => {
      const f = up([]);
      for (const m of ["POST", "PUT", "PATCH", "DELETE"]) expect((await handleStudio(req(m), ["page-watches"], d(f))).status).toBe(404);
      expect((await handleStudio(req("GET"), ["page-watches"], { env: { DEPLOY_ENV: "production" }, config })).status).toBe(404);
      expect((await handleStudio(req("GET"), ["page-watches"], { env: dev, config: null, limiter: noLimit })).status).toBe(503);
      expect((await handleStudio(req("GET"), ["page-watches"], { env: dev, config, fetchFn: f, limiter: { hit: () => false } as never })).status).toBe(429);
      expect(f).not.toHaveBeenCalled();
    });
    it("returns 502 on a bad body or failure, and logs no URL", async () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      const bad = [up([{ ...watch(1), apiKey: "sk-LEAK" }]), up([{ id: "w1" }]), vi.fn(async () => Response.json({}, { status: 500 })), vi.fn(async () => { throw new Error("https://secret-1.example/pricing"); })];
      for (const f of bad) expect((await handleStudio(req("GET"), ["page-watches"], d(f))).status).toBe(502);
      expect(JSON.stringify(spy.mock.calls)).not.toMatch(/secret|example|sk-LEAK/);
      spy.mockRestore();
    });
  });

  describe("spend usage (H22)", () => {
    const usage = {
      day: "2026-11-18", month: "2026-11",
      project: { spentUsd: 0.4, capUsd: 1, raiseUsd: 0 }, total: { spentUsd: 2.5, capUsd: 10 },
      monthSpentUsd: 3.2, state: "ok", capItem: null,
    };
    const up = (body: unknown) => vi.fn(async () => Response.json(body));
    const d = (f: unknown) => ({ env: dev, config, fetchFn: f as typeof fetch, limiter: noLimit });
    const u = (m = "GET") => req(m, "http://web/api/studio/usage");
    it("forwards GET /studio/usage with the gateway's identity and returns the body", async () => {
      const f = up({ ...usage, state: "project_cap", capItem: { id: `inb_${"a".repeat(20)}`, actions: ["raise_limit", "wait"] } });
      const r = await handleStudio(u(), ["usage"], d(f));
      expect(r.status).toBe(200);
      expect((await r.json()).capItem.actions).toEqual(["raise_limit", "wait"]);
      const call = (f.mock.calls as unknown as Array<[string, { method: string; headers: Record<string, string> }]>)[0]!;
      expect(call[0]).toBe("http://agents/studio/usage");
      expect(call[1].method).toBe("GET");
      expect(call[1].headers["x-wisentry-project"]).toBe("dev-project");
    });
    it("refuses writes and is dev only", async () => {
      const f = up(usage);
      for (const m of ["POST", "PUT", "PATCH", "DELETE"]) expect((await handleStudio(u(m), ["usage"], d(f))).status).toBe(404);
      expect((await handleStudio(u(), ["usage"], { env: { DEPLOY_ENV: "production" }, config })).status).toBe(404);
      expect(f).not.toHaveBeenCalled();
    });
    it("returns 502 on a stray field, a negative or missing number, a bad item id or state", async () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      const bad = [
        { ...usage, email: "founder@example.com" },
        { ...usage, project: { ...usage.project, spentUsd: -1 } },
        { ...usage, total: { capUsd: 10 } },
        { ...usage, capItem: { id: "x", actions: ["wait"] } },
        { ...usage, capItem: { id: `inb_${"a".repeat(20)}`, actions: ["approve"] } },
        { ...usage, state: "maybe" },
      ];
      for (const b of bad) expect((await handleStudio(u(), ["usage"], d(up(b)))).status).toBe(502);
      expect(JSON.stringify(spy.mock.calls)).not.toMatch(/founder|example/);
      spy.mockRestore();
    });
  });

  describe("AI claims (#177)", () => {
    const claims = {
      today: "2026-11-11", window: { from: "2026-10-13", to: "2026-11-11", days: 30 }, checked: false,
      counts: { supported: 0, contradicted: 0, unverified: 1 },
      claims: [{
        promptText: "best serum", engineId: "chatgpt", day: "2026-11-10", surface: "api", claim: "Lumen ships to Germany", label: "unverified", cause: "not_checked",
        facts: [{ text: "Countries: Germany", origin: "founder" }], citations: [{ url: "https://byrdie.com/a", title: "Byrdie", domain: "byrdie.com" }],
      }],
    };
    const up = (body: unknown) => vi.fn(async () => Response.json(body));
    const d = (f: unknown) => ({ env: dev, config, fetchFn: f as typeof fetch, limiter: noLimit });
    const c = (m = "GET", url = "http://web/api/studio/claims") => req(m, url);
    it("forwards GET /visibility/claims with the gateway's identity and no query", async () => {
      const f = up(claims);
      const r = await handleStudio(c("GET", "http://web/api/studio/claims?range=90&project=evil"), ["claims"], d(f));
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual(claims);
      const call = (f.mock.calls as unknown as Array<[string, { method: string; headers: Record<string, string> }]>)[0]!;
      expect(call[0]).toBe("http://agents/visibility/claims");
      expect(call[1].headers["x-wisentry-project"]).toBe("dev-project");
    });
    it("refuses writes and is dev only", async () => {
      const f = up(claims);
      for (const m of ["POST", "PUT", "PATCH", "DELETE"]) expect((await handleStudio(c(m), ["claims"], d(f))).status).toBe(404);
      expect((await handleStudio(c(), ["claims"], { env: { DEPLOY_ENV: "production" }, config })).status).toBe(404);
      expect(f).not.toHaveBeenCalled();
    });
    it("returns 502 on a stray field or an unsafe link, and logs no claim text", async () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      const row = claims.claims[0]!;
      const bad = [{ ...claims, email: "founder@example.com" }, { ...claims, claims: [{ ...row, citations: [{ ...row.citations[0], url: "javascript:x" }] }] }];
      for (const b of bad) expect((await handleStudio(c(), ["claims"], d(up(b)))).status).toBe(502);
      expect(JSON.stringify(spy.mock.calls)).not.toMatch(/founder|Lumen|Germany/);
      spy.mockRestore();
    });
  });

  describe("AI sources and gaps (#177 item 5)", () => {
    const gaps = {
      today: "2026-11-11", window: { from: "2026-10-13", to: "2026-11-11", days: 30 },
      answers: 1, questions: 1, gapQuestions: 1, ownedDomains: ["lumen.example"], counts: { owned: 0, earned: 0, competitor: 1 },
      sources: [{ domain: "glow.example", label: "competitor", citations: 1, questions: 1, urls: [{ url: "https://glow.example/x", title: "Glow", count: 1 }] }],
      gaps: [{
        promptText: "best serum", tags: [], answers: 1, gapAnswers: 1, lastDay: "2026-11-10", engines: [{ engineId: "chatgpt", surface: "api" }], competitors: ["Glow"],
        sources: [{ domain: "glow.example", label: "competitor", count: 1, urls: [{ url: "https://glow.example/x", title: "Glow" }] }],
      }],
    };
    const up = (body: unknown) => vi.fn(async () => Response.json(body));
    const d = (f: unknown) => ({ env: dev, config, fetchFn: f as typeof fetch, limiter: noLimit });
    const g = (m = "GET", url = "http://web/api/studio/gaps") => req(m, url);
    it("forwards GET /visibility/gap-list with the gateway's identity and no query", async () => {
      const f = up(gaps);
      const r = await handleStudio(g("GET", "http://web/api/studio/gaps?range=90&project=evil"), ["gaps"], d(f));
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual(gaps);
      const call = (f.mock.calls as unknown as Array<[string, { method: string; headers: Record<string, string> }]>)[0]!;
      expect(call[0]).toBe("http://agents/visibility/gap-list");
      expect(call[1].headers["x-wisentry-project"]).toBe("dev-project");
    });
    it("refuses writes and is dev only", async () => {
      const f = up(gaps);
      for (const m of ["POST", "PUT", "PATCH", "DELETE"]) expect((await handleStudio(g(m), ["gaps"], d(f))).status).toBe(404);
      expect((await handleStudio(g(), ["gaps"], { env: { DEPLOY_ENV: "production" }, config })).status).toBe(404);
      expect(f).not.toHaveBeenCalled();
    });
    it("returns 502 on a stray field, an id or an unsafe link, and logs no prompt text", async () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      const row = gaps.gaps[0]!;
      const bad = [
        { ...gaps, email: "founder@example.com" },
        { ...gaps, gaps: [{ ...row, promptId: "prm_x" }] },
        { ...gaps, gaps: [{ ...row, sources: [{ ...row.sources[0], urls: [{ url: "javascript:x", title: "Glow" }] }] }] },
      ];
      for (const b of bad) expect((await handleStudio(g(), ["gaps"], d(up(b)))).status).toBe(502);
      expect(JSON.stringify(spy.mock.calls)).not.toMatch(/founder|best serum|Glow/);
      spy.mockRestore();
    });
  });
});
