import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createRateLimiter } from "@/server/agents/rate-limit";
import { createLiveSource } from "@/server/dashboard/live";
import { runAction, type ActionDeps } from "@/server/dashboard/settings-core";

const LIVE = { DASHBOARD_SOURCE: "live", DEPLOY_ENV: "development", AGENTS_URL: "http://agents.local:4111", MASTRA_INTERNAL_TOKEN: "t".repeat(32) };
const SESSION = { userId: "dev-user", projectId: "dev-project" };
const ENT = "ent_abcdefghij0123456789";
const PRM = "prm_abcdefghij0123456789";
const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

function deps(over: Partial<ActionDeps> = {}, reply: () => Response = () => res(200, { ok: true })) {
  const fetchFn = vi.fn(async () => reply());
  const invalidate = vi.fn();
  const d: ActionDeps = { env: LIVE, getSession: () => SESSION, limiter: createRateLimiter({ max: 20, windowMs: 60_000 }), invalidate, fetchFn: fetchFn as unknown as typeof fetch, ...over };
  return { d, fetchFn, invalidate };
}
const sent = (fetchFn: ReturnType<typeof deps>["fetchFn"]) => {
  const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
  return { url, method: init.method, body: init.body ? JSON.parse(String(init.body)) : undefined, headers: init.headers as Record<string, string> };
};

describe("settings actions", () => {
  it("sends each action to the right agents route, with the session identity, then expires the project's cache", async () => {
    const cases: [unknown, string, string, unknown][] = [
      [{ type: "settings", patch: { cadence: "daily", engines: ["chatgpt"] } }, "PATCH", "/visibility/settings", { cadence: "daily", engines: ["chatgpt"] }],
      [{ type: "settings", patch: { crawlPageCap: 20 } }, "PATCH", "/visibility/settings", { crawlPageCap: 20 }],
      [{ type: "settings", patch: { crawlPageCap: null } }, "PATCH", "/visibility/settings", { crawlPageCap: null }],
      [{ type: "saveEntity", name: "Halo", domains: ["halo.example"] }, "POST", "/visibility/entities", { name: "Halo", domains: ["halo.example"] }],
      [{ type: "saveEntity", id: ENT, name: "Halo", enabled: false }, "PATCH", `/visibility/entities/${ENT}`, { name: "Halo", enabled: false }],
      [{ type: "removeEntity", id: ENT }, "DELETE", `/visibility/entities/${ENT}`, undefined],
      [{ type: "savePrompt", text: "best vitamin c serum", tags: ["serum"] }, "POST", "/visibility/prompts", { text: "best vitamin c serum", tags: ["serum"] }],
      [{ type: "setPrompt", id: PRM, enabled: false }, "PATCH", `/visibility/prompts/${PRM}`, { enabled: false }],
    ];
    for (const [input, method, path, body] of cases) {
      const { d, fetchFn, invalidate } = deps();
      expect(await runAction(d, input)).toEqual({ ok: true });
      const s = sent(fetchFn);
      expect(s).toMatchObject({ url: `http://agents.local:4111${path}`, method, body });
      expect(s.headers).toMatchObject({ "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project" });
      expect(invalidate).toHaveBeenCalledWith("dash:dev-project");
    }
  });

  it("does nothing in sample mode", async () => {
    const { d, fetchFn, invalidate } = deps({ env: {} });
    expect(await runAction(d, { type: "removeEntity", id: ENT })).toEqual({ ok: false, code: "sample" });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("rejects bad input before any call, including a project id smuggled in", async () => {
    for (const bad of [{ type: "removeEntity", id: "../x" }, { type: "savePrompt", text: "hi" }, { type: "settings", patch: { projectId: "evil" } }, { type: "nope" }, null,
      ...[0, -1, 1.5, 201, "20"].map((crawlPageCap) => ({ type: "settings", patch: { crawlPageCap } }))]) {
      const { d, fetchFn } = deps();
      expect(await runAction(d, bad)).toEqual({ ok: false, code: "invalid" });
      expect(fetchFn).not.toHaveBeenCalled();
    }
  });

  it("limits to 20 writes a minute per user", async () => {
    const { d, fetchFn } = deps();
    for (let i = 0; i < 20; i++) expect((await runAction(d, { type: "settings", patch: { paused: true } })).ok).toBe(true);
    expect(await runAction(d, { type: "settings", patch: { paused: true } })).toEqual({ ok: false, code: "rate_limited" });
    expect(fetchFn).toHaveBeenCalledTimes(20);
  });

  it("passes a short reason when the agents server refuses, and does not expire the cache", async () => {
    const { d, invalidate } = deps({}, () => res(400, { error: "target_terms_blocked" }));
    expect(await runAction(d, { type: "settings", patch: { engines: ["google-ai-overview"] } })).toEqual({ ok: false, code: "rejected", error: "target_terms_blocked" });
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("reports unavailable when the agents server is down or there is no session", async () => {
    const down = deps({}, () => res(503, {}));
    expect(await runAction(down.d, { type: "settings", patch: { paused: true } })).toEqual({ ok: false, code: "unavailable" });
    const none = deps({ getSession: () => { throw new Error("no auth"); } });
    expect(await runAction(none.d, { type: "settings", patch: { paused: true } })).toEqual({ ok: false, code: "unavailable" });
    expect(none.fetchFn).not.toHaveBeenCalled();
  });
});

describe("live settings from the agents server", () => {
  const cfg = { baseUrl: "http://agents.local:4111", token: "tok_secret_value_1234567890", timeoutMs: 50 };
  const reply = {
    settings: { engines: ["chatgpt"], cadence: "weekly", timezone: "UTC", paused: false, maxUsdRun: 0.5, maxUsdMonth: 10, seededBriefVersion: 1 },
    entities: [
      { id: ENT, kind: "brand", name: "Lumen", domains: ["lumen.example"], aliases: [], entityKey: "lumen.example", source: "brief", enabled: true },
      { id: "ent_bbbbbbbbbb0123456789", kind: "competitor", name: "Halo", domains: [], aliases: [], entityKey: "halo", source: "brief", enabled: true },
    ],
    prompts: [{ id: PRM, text: "best vitamin c serum", tags: ["serum"], systemTags: ["non_branded"], source: "brief", enabled: true }],
  };
  const live = (r: () => Response) => createLiveSource({ cfg, session: SESSION, fetchFn: (async () => r()) as unknown as typeof fetch });

  it("carries the crawl page cap setting, and reads an older reply without it as no setting", async () => {
    const withCap = await live(() => res(200, { ...reply, settings: { ...reply.settings, crawlPageCap: 25 } })).settings("dev-project");
    expect(withCap.status === "ok" && withCap.data.crawlPageCap).toBe(25);
    const older = await live(() => res(200, reply)).settings("dev-project");
    expect(older.status === "ok" && older.data.crawlPageCap).toBeNull();
  });
  it("builds the settings view without sample numbers", async () => {
    const r = await live(() => res(200, reply)).settings("dev-project");
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.isSample).toBe(false);
    expect(r.mode).toBe("live");
    expect(r.data.brand).toMatchObject({ name: "Lumen", domain: "lumen.example", website: "https://lumen.example" });
    expect(r.data.competitors).toEqual([{ id: "ent_bbbbbbbbbb0123456789", name: "Halo", domain: "" }]);
    expect(r.data.prompts).toEqual([expect.objectContaining({ id: PRM, text: "best vitamin c serum", enabled: true, tags: ["serum"], visibility: 0, series: [] })]);
    expect(r.data.tags).toEqual(["serum"]);
  });

  it("is empty before a brand is seeded, and an error when the server fails or answers oddly", async () => {
    expect(await live(() => res(200, { ...reply, entities: [] })).settings("p")).toEqual({ status: "empty", mode: "live", reason: "no_brand" });
    expect(await live(() => res(404, {})).settings("p")).toEqual({ status: "empty", mode: "live", reason: "no_brand" });
    expect(await live(() => res(500, {})).settings("p")).toEqual({ status: "error", mode: "live", code: "unavailable" });
    expect(await live(() => res(200, { nope: true })).settings("p")).toEqual({ status: "error", mode: "live", code: "bad_data" });
  });

  it("core is the brand part of the same read", async () => {
    const r = await live(() => res(200, reply)).core("dev-project");
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(Object.keys(r.data).sort()).toEqual(["brand", "competitors", "models"]);
  });
});
