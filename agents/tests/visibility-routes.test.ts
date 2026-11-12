import { beforeEach, describe, expect, it } from "vitest";
import { emptyBrief } from "../src/brief/schema";
import { createVisibilityRoutes } from "../src/visibility/routes";
import { memoryVisStore } from "../src/visibility/store-memory";
import type { VisStore } from "../src/visibility/store";

const token = "t".repeat(32);
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project" };
const other = { ...good, "x-wisentry-project": "other-project" };

function ctx(method: string, body: unknown, headers: Record<string, string>, params: Record<string, string> = {}) {
  const h = new Headers(headers);
  const raw = new Request("http://agents/x", { method, headers: h, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  return { req: { header: (n: string) => h.get(n) ?? undefined, raw, param: (n: string) => params[n] }, json: (b: unknown, status = 200) => Response.json(b, { status }) };
}
const f = <T,>(value: T) => ({ status: "observed" as const, value, quote: "q" });
let store: VisStore;
let routes: Route[];
let latestBrief: ReturnType<typeof brief> | null;
const brief = (p: string) => ({ ...emptyBrief({ projectId: p, sourceUrl: "https://lumen.example", createdBy: "site" }), version: 1, product: f("Lumen"), competitors: f(["Halo"]), keywords: f(["vitamin c serum"]) });
const find = (method: string, path: string) => routes.find((r) => r.method === method && r.path === path)!;
const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = good, params: Record<string, string> = {}) => {
  const res = await find(method, path).handler(ctx(method, body, headers, params));
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
};

beforeEach(() => {
  store = memoryVisStore();
  latestBrief = brief("dev-project");
  routes = createVisibilityRoutes({ store, briefs: { latest: async () => latestBrief as never }, suggestPrompts: async () => ({ kind: "ok", prompts: ["how do I calm a red face"] }), internalToken: token, now: () => new Date("2026-11-11T07:00:00Z") }) as unknown as Route[];
});

describe("visibility routes", () => {
  it("refuses callers without the token or identity", async () => {
    for (const h of [{}, { ...good, authorization: "Bearer nope" }, { authorization: good.authorization, "x-wisentry-user": "dev-user" }, { ...good, "x-wisentry-project": "../x" }]) {
      expect((await call("GET", "/visibility/settings", undefined, h as Record<string, string>)).status).toBe(403);
    }
  });

  it("seeds from the latest Brief, then reads settings, entities and prompts", async () => {
    const s = await call("POST", "/visibility/seed", {});
    expect(s.status).toBe(200);
    expect(s.body.entities).toBe(2);
    const r = await call("GET", "/visibility/settings");
    expect(r.body.settings).toMatchObject({ projectId: "dev-project", cadence: "weekly", seededBriefVersion: 1 });
    expect(r.body.entities.map((e: { kind: string }) => e.kind).sort()).toEqual(["brand", "competitor"]);
    expect(r.body.prompts.length).toBeGreaterThan(0);
  });

  it("answers 404 when there is no Brief to seed from", async () => {
    latestBrief = null;
    expect((await call("POST", "/visibility/seed", {})).status).toBe(404);
  });

  it("never shows one project's rows to another", async () => {
    await call("POST", "/visibility/seed", {});
    const r = await call("GET", "/visibility/settings", undefined, other);
    expect(r.body.entities).toEqual([]);
    expect(r.body.prompts).toEqual([]);
  });

  it("updates settings, and refuses a blocked or unknown engine", async () => {
    const ok = await call("PATCH", "/visibility/settings", { engines: ["chatgpt", "claude"], cadence: "daily", paused: true, maxUsdRun: 0.25 });
    expect(ok.status).toBe(200);
    expect(ok.body.settings).toMatchObject({ engines: ["chatgpt", "claude"], cadence: "daily", paused: true, maxUsdRun: 0.25 });
    const blocked = await call("PATCH", "/visibility/settings", { engines: ["google-ai-overview"] });
    expect(blocked.status).toBe(400);
    expect(blocked.body.error).toBe("target_terms_blocked");
    expect((await call("PATCH", "/visibility/settings", { engines: ["nope"] })).status).toBe(400);
    expect((await call("PATCH", "/visibility/settings", { maxUsdRun: 500 })).status).toBe(400);
    expect((await call("PATCH", "/visibility/settings", { timezone: "Not/AZone" })).status).toBe(400);
    expect((await call("PATCH", "/visibility/settings", { userId: "evil" })).status).toBe(400);
    expect((await store.getSettings("dev-project")).engines).toEqual(["chatgpt", "claude"]);
  });

  it("adds, edits and removes a competitor, and refuses to remove the brand", async () => {
    await call("POST", "/visibility/seed", {});
    const made = await call("POST", "/visibility/entities", { name: "Fieldnote", domains: ["fieldnote.example"], aliases: ["Field note"] });
    expect(made.status).toBe(200);
    expect(made.body.entity).toMatchObject({ kind: "competitor", source: "user", entityKey: "fieldnote.example" });
    const id = made.body.entity.id as string;
    const patched = await call("PATCH", "/visibility/entities/:id", { aliases: ["Field note", "FN"], enabled: false }, good, { id });
    expect(patched.body.entity).toMatchObject({ aliases: ["Field note", "FN"], enabled: false });
    expect((await call("DELETE", "/visibility/entities/:id", undefined, good, { id })).status).toBe(200);
    const brand = (await store.listEntities("dev-project")).find((e) => e.kind === "brand")!;
    expect((await call("DELETE", "/visibility/entities/:id", undefined, good, { id: brand.id })).status).toBe(409);
    expect((await call("PATCH", "/visibility/entities/:id", { enabled: false }, other, { id: brand.id })).status).toBe(404);
  });

  it("adds and toggles a prompt, tagging it branded when it names the brand", async () => {
    await call("POST", "/visibility/seed", {});
    const made = await call("POST", "/visibility/prompts", { text: "is Lumen safe for rosacea", tags: ["safety"] });
    expect(made.body.prompt).toMatchObject({ source: "user", systemTags: ["branded"], tags: ["safety"] });
    const again = await call("POST", "/visibility/prompts", { text: "  IS lumen safe for rosacea " });
    expect(again.body.prompt.id).toBe(made.body.prompt.id);
    const off = await call("PATCH", "/visibility/prompts/:id", { enabled: false }, good, { id: made.body.prompt.id });
    expect(off.body.prompt.enabled).toBe(false);
    expect((await call("POST", "/visibility/prompts", { text: "hi" })).status).toBe(400);
    expect((await call("POST", "/visibility/prompts", { text: "x".repeat(401) })).status).toBe(400);
  });

  it("limits writes per project", async () => {
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await call("PATCH", "/visibility/settings", { paused: i % 2 === 0 })).status;
    expect(last).toBe(429);
    expect((await call("PATCH", "/visibility/settings", { paused: true }, other)).status).toBe(200);
  });

  it("rejects an oversized body", async () => {
    expect((await call("POST", "/visibility/prompts", { text: "a".repeat(20_000) })).status).toBe(400);
  });
});
