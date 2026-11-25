// FC-G1: POST /studio/capability-misses is dev only and fails closed with 403, like the studio and inbox routes. The env is injected;
// left out, it is the process env. Fakes only: the memory store and a fake clock. No model, no network, no database.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCapabilityMissRoutes } from "../src/capability/routes";
import { createMemoryCapabilityMissStore } from "../src/capability/store-memory";
import type { CapabilityMissStore } from "../src/capability/store";

const TOKEN = "t".repeat(32);
const NOW = new Date(Date.UTC(2026, 10, 25, 9));
const DAY = { from: "2026-11-25", to: "2026-11-25" };
const MISS = JSON.stringify({ widgetGroup: "customers", closestWidgetId: "persona-cards", reason: "no_match" });
const ID = { authorization: `Bearer ${TOKEN}`, "x-wisentry-user": "u1", "x-wisentry-project": "p1" };
const DEV = { DEPLOY_ENV: "development" };

type Env = Record<string, string | undefined>;
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const call = async (store: CapabilityMissStore, opts: { env?: Env; headers?: Record<string, string>; body?: string } = {}) => {
  const deps = { internalToken: TOKEN, store, clock: () => NOW, ...(opts.env ? { env: opts.env } : {}) };
  const [r] = createCapabilityMissRoutes(deps) as unknown as Route[];
  const headers = opts.headers ?? ID;
  const raw = new Request("http://x/studio/capability-misses", { method: "POST", body: opts.body ?? MISS, headers: { "content-type": "application/json", ...headers } });
  const h = new Headers(headers);
  return r!.handler({ req: { url: raw.url, raw, header: (n: string) => h.get(n) ?? undefined, param: () => undefined }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) });
};

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("POST /studio/capability-misses dev gate", () => {
  it("answers 403 Forbidden outside DEPLOY_ENV=development, even with a trusted identity, and records nothing", async () => {
    const s = createMemoryCapabilityMissStore();
    for (const env of [{}, { DEPLOY_ENV: "production" }, { DEPLOY_ENV: "staging" }, { DEPLOY_ENV: "" }, { DEPLOY_ENV: "Development" }]) {
      const r = await call(s, { env });
      expect(r.status, JSON.stringify(env)).toBe(403);
      expect(await r.json()).toEqual({ error: "Forbidden" });
    }
    expect(await s.forProject("p1", DAY)).toEqual([]);
  });

  it("answers 403 outside dev before reading the body, so a bad body is still 403", async () => {
    const r = await call(createMemoryCapabilityMissStore(), { env: { DEPLOY_ENV: "production" }, body: "not json" });
    expect(r.status).toBe(403);
  });

  it("answers 403 Forbidden, not 401, in dev without a trusted identity, and records nothing", async () => {
    const s = createMemoryCapabilityMissStore();
    const { authorization: _a, ...noToken } = ID;
    const { "x-wisentry-project": _p, ...noProject } = ID;
    const { "x-wisentry-user": _u, ...noUser } = ID;
    for (const headers of [noToken, noProject, noUser, { ...ID, authorization: `Bearer ${"x".repeat(32)}` }]) {
      const r = await call(s, { env: DEV, headers });
      expect(r.status).toBe(403);
      expect(await r.json()).toEqual({ error: "Forbidden" });
    }
    expect(await s.forProject("p1", DAY)).toEqual([]);
  });

  it("keeps 204, 400 and 503 in dev", async () => {
    const s = createMemoryCapabilityMissStore();
    expect((await call(s, { env: DEV })).status).toBe(204);
    expect((await call(s, { env: DEV, body: "not json" })).status).toBe(400);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing: CapabilityMissStore = { ...s, record: async () => { throw new Error("db down"); } };
    expect((await call(failing, { env: DEV })).status).toBe(503);
    expect(await s.forProject("p1", DAY)).toHaveLength(1);
  });

  it("defaults the env to the process env when none is injected", async () => {
    const s = createMemoryCapabilityMissStore();
    vi.stubEnv("DEPLOY_ENV", "production");
    expect((await call(s)).status).toBe(403);
    vi.stubEnv("DEPLOY_ENV", "development");
    expect((await call(s)).status).toBe(204);
    expect(await s.forProject("p1", DAY)).toHaveLength(1);
  });
});
