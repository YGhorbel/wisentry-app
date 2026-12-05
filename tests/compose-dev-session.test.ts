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
  it("a request that changes something still gets the dev session, as today", async () => {
    const post = new Request("http://localhost:3000/api/x", { method: "POST" });
    expect(await requestSession(post, { ...composeWeb, AUTH_SESSION_SECRET: "" })).toEqual(DEV);
  });
  it("an empty secret outside development is still no session", async () => {
    expect(await requestSession(new Request("http://x"), { ...composeWeb, DEPLOY_ENV: "production", AUTH_SESSION_SECRET: "" })).toBeNull();
  });
});
