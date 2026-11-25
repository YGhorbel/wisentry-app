// Founder chat step 3: POST /studio/capability-misses. The gateway reports a miss as three ids and enums; the project comes from the trusted
// headers only. Fakes only: the memory store, a fake clock and a failing fake store. No model, no network, no database.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCapabilityMissRoutes } from "../src/capability/routes";
import { createMemoryCapabilityMissStore } from "../src/capability/store-memory";
import type { CapabilityMissStore } from "../src/capability/store";

const TOKEN = "t".repeat(32);
const NOW = new Date(Date.UTC(2026, 10, 25, 9));
const DAY = { from: "2026-11-25", to: "2026-11-25" };
const CANARY = "CANARY-founder@example.com-how do my reviews compare";
const MISS = { widgetGroup: "customers", closestWidgetId: "persona-cards", reason: "no_match" };
const ID = { authorization: `Bearer ${TOKEN}`, "x-wisentry-user": "u1", "x-wisentry-project": "p1" };

type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const call = async (store: CapabilityMissStore, body: string, headers: Record<string, string> = ID) => {
  const [r] = createCapabilityMissRoutes({ internalToken: TOKEN, store, clock: () => NOW, env: { DEPLOY_ENV: "development" } }) as unknown as Route[];
  const raw = new Request("http://x/studio/capability-misses", { method: "POST", body, headers: { "content-type": "application/json", ...headers } });
  const h = new Headers(headers);
  return r!.handler({ req: { url: raw.url, raw, header: (n: string) => h.get(n) ?? undefined, param: () => undefined }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) });
};

afterEach(() => { vi.restoreAllMocks(); });

describe("POST /studio/capability-misses", () => {
  it("is one POST route on the studio path", () => {
    const rs = createCapabilityMissRoutes({ internalToken: TOKEN, store: createMemoryCapabilityMissStore() }) as unknown as Route[];
    expect(rs.map((r) => [r.method, r.path])).toEqual([["POST", "/studio/capability-misses"]]);
  });

  it("answers 403 without the token, with a wrong token, or without a project header, and records nothing", async () => {
    const s = createMemoryCapabilityMissStore();
    const { authorization: _a, ...noToken } = ID;
    const { "x-wisentry-project": _p, ...noProject } = ID;
    for (const h of [noToken, { ...ID, authorization: `Bearer ${"x".repeat(32)}` }, noProject]) {
      expect((await call(s, JSON.stringify(MISS), h)).status).toBe(403);
    }
    expect(await s.forProject("p1", DAY)).toEqual([]);
  });

  it("answers 400 for a body over 1 KB, an extra key, a bad enum, empty or non-JSON, and records nothing", async () => {
    const s = createMemoryCapabilityMissStore();
    const bodies = [
      JSON.stringify({ ...MISS, pad: "x".repeat(1100) }),
      JSON.stringify({ ...MISS, text: CANARY }),
      JSON.stringify({ ...MISS, projectId: "p2" }),
      JSON.stringify({ ...MISS, reason: "because" }),
      JSON.stringify({ widgetGroup: "customers", reason: "no_match" }),
      "", "not json",
    ];
    for (const b of bodies) expect((await call(s, b)).status, b.slice(0, 40)).toBe(400);
    expect(await s.forProject("p1", DAY)).toEqual([]);
  });

  it("answers 204 with no body and counts the miss on the clock's UTC day", async () => {
    const s = createMemoryCapabilityMissStore();
    const r1 = await call(s, JSON.stringify(MISS));
    expect(r1.status).toBe(204);
    expect(await r1.text()).toBe("");
    await call(s, JSON.stringify(MISS));
    expect(await s.forProject("p1", DAY)).toEqual([{ ...MISS, day: "2026-11-25", n: 2 }]);
  });

  it("takes the project from the trusted header only", async () => {
    const s = createMemoryCapabilityMissStore();
    expect((await call(s, JSON.stringify(MISS), { ...ID, "x-wisentry-project": "p7" })).status).toBe(204);
    expect(await s.forProject("p7", DAY)).toHaveLength(1);
    expect(await s.forProject("p1", DAY)).toEqual([]);
  });

  it("answers 503 when the store fails, and the logs carry only the step, reason and group", async () => {
    const lines: string[] = [];
    for (const m of ["info", "warn", "error", "log"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { lines.push(a.map(String).join(" ")); });
    const ok = createMemoryCapabilityMissStore();
    await call(ok, JSON.stringify(MISS));
    await call(ok, JSON.stringify({ ...MISS, text: CANARY }));
    const failing: CapabilityMissStore = { ...ok, record: async () => { throw new Error(`db down ${CANARY}`); } };
    expect((await call(failing, JSON.stringify(MISS))).status).toBe(503);
    expect(lines.length).toBeGreaterThan(0);
    const all = lines.join("\n");
    expect(all).not.toContain("CANARY");
    expect(all).not.toContain("example.com");
    expect(all).not.toContain("persona-cards");
    expect(all).not.toContain("p1");
    expect(all).toContain("no_match");
  });
});
