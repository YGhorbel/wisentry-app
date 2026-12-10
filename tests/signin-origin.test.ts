// @vitest-environment node
import { describe, expect, it } from "vitest";
import { metadata as signinMeta } from "@/app/signin/page";
import { metadata as verifyMeta } from "@/app/signin/verify/page";
import { handleMagic } from "@/server/auth/magic";

/**
 * A9 (alpha Playwright run): the sign-in pages set `referrer: "no-referrer"`, so Chrome posted both forms with `Origin: null` and the
 * magic route's strict origin check answered 403. The rule below is the Fetch spec's "serializing a request origin" for a same-origin,
 * same-scheme form POST (https://fetch.spec.whatwg.org/#serializing-a-request-origin): only `no-referrer` turns the Origin into "null".
 */
const SITE = "http://localhost:3000";
const env = { DEPLOY_ENV: "development", AUTH_SESSION_SECRET: "s".repeat(40), AUTH_SITE_URL: SITE, MAILPIT_URL: "http://mailpit:8025" };
const agents = { baseUrl: "http://agents:4111", token: "i".repeat(32), timeoutMs: 1000 };
const USER = "u_AAAAAAAAAAAAAAAAAAAAAA";
const TOKEN = "T".repeat(43);

const originSentBySameOriginPost = (policy: unknown): string => (policy === "no-referrer" ? "null" : SITE);
const fetchFn = (async (url: string | URL | Request) => String(url).endsWith("/auth/link")
  ? Response.json({ token: TOKEN, expiresAt: "2026-11-19T10:15:00Z" })
  : Response.json({ userId: USER, projectId: `proj-${USER}` })) as typeof fetch;
const post = (action: string, origin: string, fields: Record<string, string>) => new Request(`${SITE}/api/auth/${action}`, {
  method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin, "cloudfront-viewer-address": "203.0.113.7:1234" },
  body: new URLSearchParams(fields).toString(),
});
const deps = { env, agents, fetchFn, mailer: { send: async () => {} }, limiter: { hit: () => true } };

describe("sign-in pages keep the Origin their forms post with (A9)", () => {
  const pages: { name: string; meta: { referrer?: unknown }; action: string; fields: Record<string, string> }[] = [
    { name: "/signin", meta: signinMeta, action: "magic", fields: { email: "a@example.test" } },
    { name: "/signin/verify", meta: verifyMeta, action: "verify", fields: { token: TOKEN } },
  ];
  for (const p of pages) {
    it(`${p.name} posts with the site's Origin, which the magic route accepts`, async () => {
      const res = await handleMagic(post(p.action, originSentBySameOriginPost(p.meta.referrer), p.fields), p.action, deps);
      expect(res.status).toBe(303);
    });
    it(`${p.name} still sends no path to other sites`, () => {
      expect(["same-origin", "strict-origin"]).toContain(p.meta.referrer);
    });
  }
  it("the route still refuses a form posted with Origin: null", async () => {
    for (const p of pages) expect((await handleMagic(post(p.action, "null", p.fields), p.action, deps)).status).toBe(403);
  });
});
