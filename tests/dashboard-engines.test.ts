import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { ENGINE_IDS, MODELS, TEST_ENGINES } from "@/lib/dashboard/data";
import { isWonLostModel } from "@/lib/dashboard/won-lost";
import { createRateLimiter } from "@/server/agents/rate-limit";
import { runAction, type ActionDeps } from "@/server/dashboard/settings-core";
import { ENGINES } from "../agents/src/visibility/engines";

// PR #230 open item: the agents server knows six answer engines (five shown, plus the gemini-ungrounded test engine), while the dashboard's
// copy said five. agents/src/visibility/engines.ts has no imports, so this test reads it by relative path and fails on any drift.

const LIVE = { DASHBOARD_SOURCE: "live", DEPLOY_ENV: "development", AGENTS_URL: "http://agents.local:4111", MASTRA_INTERNAL_TOKEN: "t".repeat(32) };
const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
function deps() {
  const fetchFn = vi.fn(async () => res(200, { ok: true }));
  const d: ActionDeps = { env: LIVE, getSession: () => ({ userId: "dev-user", projectId: "dev-project" }), limiter: createRateLimiter({ max: 20, windowMs: 60_000 }), invalidate: vi.fn(), fetchFn: fetchFn as unknown as typeof fetch };
  return { d, fetchFn };
}

describe("dashboard engine list", () => {
  it("lists every engine the agents server knows: the shown models plus the test engines", () => {
    expect([...ENGINE_IDS].sort()).toEqual(ENGINES.map((e) => e.id).sort());
    expect(ENGINE_IDS).toHaveLength(ENGINES.length);
    expect(ENGINE_IDS).toEqual([...MODELS.map((m) => m.id), ...TEST_ENGINES.map((e) => e.id)]);
  });

  it("keeps the test engines out of the shown models and out of won-lost", () => {
    expect(TEST_ENGINES.map((e) => e.id)).toEqual(["gemini-ungrounded"]);
    for (const e of TEST_ENGINES) {
      expect(MODELS.map((m) => m.id)).not.toContain(e.id);
      expect(isWonLostModel(e.id)).toBe(false);
    }
  });

  it("accepts a settings patch naming every engine, and refuses one longer than the list", async () => {
    const ok = deps();
    expect(await runAction(ok.d, { type: "settings", patch: { engines: [...ENGINE_IDS] } })).toEqual({ ok: true });
    expect(JSON.parse(String((ok.fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ engines: [...ENGINE_IDS] });
    const tooMany = deps();
    expect(await runAction(tooMany.d, { type: "settings", patch: { engines: [...ENGINE_IDS, "extra"] } })).toEqual({ ok: false, code: "invalid" });
    expect(tooMany.fetchFn).not.toHaveBeenCalled();
  });
});
