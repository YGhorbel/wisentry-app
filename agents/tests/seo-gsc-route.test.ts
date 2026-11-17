import { describe, expect, it } from "vitest";
import type { GscRunResult } from "../src/seo/gsc/run";
import { memGscStore } from "../src/seo/gsc/store";
import { createSeoRoutes } from "../src/seo/routes";
import { memCrawlStore } from "../src/seo/store";

const token = "t".repeat(32);
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project" };
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };

function ctx(body: unknown, headers: Record<string, string>) {
  const h = new Headers(headers);
  return { req: { header: (n: string) => h.get(n) ?? undefined, url: "http://agents/seo/gsc/pull", json: async () => { if (body === undefined) throw new Error("no body"); return body; } }, json: (b: unknown, status = 200) => Response.json(b, { status }) };
}
function setup(result: GscRunResult = { status: "not_configured", reason: "GSC_KEY_FILE is not set" }) {
  const calls: unknown[] = [];
  const routes = createSeoRoutes({ gsc: memGscStore(), crawl: memCrawlStore(), internalToken: token, pullGsc: async (i) => { calls.push(i); return result; } }) as unknown as Route[];
  const post = async (body: unknown, headers: Record<string, string> = good) => {
    const res = await routes.find((r) => r.method === "POST" && r.path === "/seo/gsc/pull")!.handler(ctx(body, headers));
    return { status: res.status, body: (await res.json()) as any };
  };
  return { calls, post, routes };
}

describe("POST /seo/gsc/pull", () => {
  it("is not registered when no runner is wired", () => {
    const rs = createSeoRoutes({ gsc: memGscStore(), crawl: memCrawlStore(), internalToken: token }) as unknown as Route[];
    expect(rs.some((r) => r.path === "/seo/gsc/pull")).toBe(false);
  });
  it("refuses callers without the token or identity", async () => {
    const { post, calls } = setup();
    expect((await post({ siteUrl: "sc-domain:a.example" }, {})).status).toBe(403);
    expect(calls).toEqual([]);
  });
  it("rejects a missing or malformed body", async () => {
    const { post, calls } = setup();
    expect((await post(undefined)).status).toBe(400);
    expect((await post({ siteUrl: "nope" })).status).toBe(400);
    expect((await post({ siteUrl: "sc-domain:a.example", days: 9999 })).status).toBe(400);
    expect(calls).toEqual([]);
  });
  it("runs for the caller's own project only, ignoring any project id in the body", async () => {
    const { post, calls } = setup();
    const r = await post({ siteUrl: "sc-domain:a.example", projectId: "someone-else" });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ status: "not_configured", reason: "GSC_KEY_FILE is not set" });
    expect(calls).toEqual([{ projectId: "dev-project", siteUrl: "sc-domain:a.example", days: 28 }]);
  });
  it("maps busy to 409 and error to 502 without a body from Google", async () => {
    expect((await setup({ status: "busy" }).post({ siteUrl: "sc-domain:a.example" })).status).toBe(409);
    const e = await setup({ status: "error", message: "Search Console request failed (status 500)" }).post({ siteUrl: "sc-domain:a.example" });
    expect(e.status).toBe(502);
  });
});
