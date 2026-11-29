// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { sampleSource } from "@/lib/dashboard/source/sample";
import { handleConsent } from "@/server/agents/consent";
import { handleMonitor } from "@/server/agents/monitor";
import { handleState } from "@/server/agents/onboarding";
import { handleProjectSite } from "@/server/agents/project-site";
import { handleReport } from "@/server/agents/report";
import { handleStudio } from "@/server/agents/studio";
import { SESSION_COOKIE } from "@/server/auth/oidc";
import { signSession } from "@/server/auth/session-token";
import { handleAsk } from "@/server/studio/ask";

const SECRET = "s".repeat(40);
const env = { DEPLOY_ENV: "development", AUTH_SESSION_SECRET: SECRET, AUTH_SITE_URL: "http://localhost:3000" };
const config = { baseUrl: "http://agents", token: "t".repeat(32), timeoutMs: 1000 };
const noLimit = { hit: () => true } as never;
const A = "u_AAAAAAAAAAAAAAAAAAAAAA", B = "u_BBBBBBBBBBBBBBBBBBBBBB";
const cookieFor = async (u: string) => `${SESSION_COOKIE}=${await signSession(u, SECRET)}`;

describe("gateways once magic-link sign-in is on (D3)", () => {
  it("answer 401 with no session, and never fall back to the dev session", async () => {
    const fetchFn = vi.fn(async () => Response.json({ rows: [] }));
    const d = { env, config, fetchFn: fetchFn as never, limiter: noLimit, readLimiter: noLimit, writeLimiter: noLimit };
    const get = (path: string) => new Request(`http://localhost:3000${path}`);
    const post = (path: string) => new Request(`http://localhost:3000${path}`, { method: "POST", headers: { origin: "http://localhost:3000", "content-type": "application/json" }, body: "{}" });
    const answers = [
      await handleStudio(get("/api/studio/schedules"), ["schedules"], d),
      await handleMonitor(get("/api/monitor/feeds"), ["feeds"], d),
      await handleReport(get("/api/report/x"), ["x"], d),
      await handleConsent(post("/api/consent"), d),
      await handleProjectSite(get("/api/projects/site"), d),
      await handleState(get("/api/onboarding/state"), d),
      await handleAsk(post("/api/studio/ask"), { env, sourceFor: () => sampleSource, limiter: noLimit }),
    ];
    for (const r of answers) { expect(r.status).toBe(401); expect(await r.json()).toEqual({ error: "Sign in required" }); }
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("send each founder's own user and project upstream, so one cannot read another's", async () => {
    const fetchFn = vi.fn(async () => Response.json({ rows: [] }));
    const d = { env, config, fetchFn: fetchFn as never, limiter: noLimit };
    for (const u of [A, B]) {
      const r = await handleStudio(new Request("http://localhost:3000/api/studio/schedules", { headers: { cookie: await cookieFor(u), "x-wisentry-project": `proj-${A}` } }), ["schedules"], d);
      expect(r.status).toBe(200);
    }
    const calls = fetchFn.mock.calls as unknown as Array<[string, { headers: Record<string, string> }]>;
    expect(calls.map((c) => [c[1].headers["x-wisentry-user"], c[1].headers["x-wisentry-project"]])).toEqual([[A, `proj-${A}`], [B, `proj-${B}`]]);
  });
  it("ask works for a signed-in founder (no longer development only)", async () => {
    const r = await handleAsk(new Request("http://localhost:3000/api/studio/ask", { method: "POST", headers: { origin: "http://localhost:3000", cookie: await cookieFor(A), "content-type": "application/json" }, body: JSON.stringify({ text: "Chart my share of voice" }) }), { env, sourceFor: () => sampleSource, limiter: noLimit });
    expect(r.status).toBe(200);
  });
});
