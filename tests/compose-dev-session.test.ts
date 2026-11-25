import { describe, expect, it } from "vitest";
import { requestSession } from "@/server/agents/request-session";

/**
 * compose.yaml passes `AUTH_SESSION_SECRET: ${AUTH_SESSION_SECRET:-}` to the web service, so a founder without the value in the root .env gets an
 * empty string, not an unset variable. That must keep today's fixed dev session in development, and still give no session outside it.
 */
const composeWeb = { DEPLOY_ENV: "development", DEV_PROJECT_ID: "", AGENTS_URL: "http://agents:4111", MASTRA_INTERNAL_TOKEN: "t".repeat(32) };
const DEV = { userId: "dev-user", projectId: "dev-project" };

describe("compose web env with no AUTH_SESSION_SECRET value", () => {
  it("an empty secret keeps the fixed dev session in development", async () => {
    expect(await requestSession(new Request("http://localhost:3000/api/x"), { ...composeWeb, AUTH_SESSION_SECRET: "" })).toEqual(DEV);
  });
  it("a blank secret (spaces only) also keeps the fixed dev session", async () => {
    expect(await requestSession(new Request("http://localhost:3000/api/x"), { ...composeWeb, AUTH_SESSION_SECRET: "   " })).toEqual(DEV);
  });
  it("a request that changes something from our own site still gets the dev session", async () => {
    const post = new Request("http://localhost:3000/api/x", { method: "POST", headers: { origin: "http://localhost:3000" } });
    expect(await requestSession(post, { ...composeWeb, AUTH_SESSION_SECRET: "" })).toEqual(DEV);
  });
  it("an empty secret outside development is still no session", async () => {
    expect(await requestSession(new Request("http://x"), { ...composeWeb, DEPLOY_ENV: "production", AUTH_SESSION_SECRET: "" })).toBeNull();
  });
});

/**
 * The fixed dev session follows the signed-in rule for state-changing requests: POST, PUT, PATCH and DELETE need our own Origin, so a page on another
 * site cannot change the dev project through the developer's browser. Our origin is AUTH_SITE_URL (compose sets it), else NEXT_PUBLIC_SITE_URL, else
 * the request's own origin when that is a loopback host (plain `npm run dev`; a rebound foreign hostname is refused).
 */
describe("fixed dev session: Origin on state-changing requests", () => {
  const dev = { DEPLOY_ENV: "development" };
  const req = (method: string, origin?: string, url = "http://localhost:3000/api/x") =>
    new Request(url, { method, headers: origin === undefined ? {} : { origin } });

  it.each(["POST", "PUT", "PATCH", "DELETE"])("%s from our own origin gets the dev session", async (m) => {
    expect(await requestSession(req(m, "http://localhost:3000"), dev)).toEqual(DEV);
  });
  it.each(["POST", "PUT", "PATCH", "DELETE"])("%s with no, a foreign, a null or an other-scheme Origin gets no session", async (m) => {
    for (const origin of [undefined, "https://evil.example", "null", "https://localhost:3000", "http://localhost:3001"]) {
      expect(await requestSession(req(m, origin), dev), String(origin)).toBeNull();
    }
  });
  it("GET and HEAD keep the dev session without an Origin, as before", async () => {
    expect(await requestSession(req("GET"), dev)).toEqual(DEV);
    expect(await requestSession(req("HEAD"), dev)).toEqual(DEV);
  });
  it("the compose web env (AUTH_SITE_URL set, empty secret) accepts that origin only", async () => {
    const env = { ...composeWeb, AUTH_SESSION_SECRET: "", AUTH_SITE_URL: "http://localhost:3000" };
    expect(await requestSession(req("POST", "http://localhost:3000"), env)).toEqual(DEV);
    expect(await requestSession(req("POST", "http://127.0.0.1:3000", "http://127.0.0.1:3000/api/x"), env)).toBeNull();
  });
  it("NEXT_PUBLIC_SITE_URL names our origin when AUTH_SITE_URL is unset", async () => {
    const env = { ...dev, NEXT_PUBLIC_SITE_URL: "http://localhost:4000/" };
    expect(await requestSession(req("POST", "http://localhost:4000"), env)).toEqual(DEV);
    expect(await requestSession(req("POST", "http://localhost:3000"), env)).toBeNull();
  });
  it("with no site URL set, a rebound foreign hostname is not our origin (DNS rebinding)", async () => {
    expect(await requestSession(req("POST", "http://evil.example:3000", "http://evil.example:3000/api/x"), dev)).toBeNull();
    expect(await requestSession(req("POST", "http://127.0.0.1:3000", "http://127.0.0.1:3000/api/x"), dev)).toEqual(DEV);
  });
  it("a site URL that is not an address gives no session to a write", async () => {
    expect(await requestSession(req("POST", "http://localhost:3000"), { ...dev, AUTH_SITE_URL: "not a url" })).toBeNull();
    expect(await requestSession(req("POST", "null"), { ...dev, AUTH_SITE_URL: "data:text/plain,x" }), "opaque origin").toBeNull();
  });
});
