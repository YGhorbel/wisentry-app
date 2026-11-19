// GET /seo/prompt-research: read-only route over rankPrompts. Fake GSC, vis and match stores only.
import { describe, expect, it } from "vitest";
import { createSeoRoutes } from "../src/seo/routes";
import { memCrawlStore } from "../src/seo/store";
import { memGscStore } from "../src/seo/gsc/store";
import { memMatchStore } from "../src/seo/match-store";
import { MATCH_METHOD } from "../src/seo/match";
import { rankPrompts } from "../src/seo/prompt-research";
import { memoryVisStore } from "../src/visibility/store-memory";
import { newPromptId } from "../src/visibility/types";
import { promptHash } from "../src/visibility/seed";

const token = "t".repeat(32);
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project" };
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const ctx = (url: string, headers: Record<string, string>) => {
  const h = new Headers(headers);
  return { req: { header: (n: string) => h.get(n) ?? undefined, url, raw: new Request(url, { headers: h }) }, json: (b: unknown, status = 200) => Response.json(b, { status }) };
};

async function setup(count = 2, withRoute = true) {
  const gsc = memGscStore(), vis = memoryVisStore(), matches = memMatchStore();
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const id = newPromptId(), text = `prompt ${i}`;
    ids.push(id);
    await vis.savePrompt({ id, projectId: "dev-project", text, textHash: promptHash(text), tags: [], systemTags: [], source: "user", enabled: true });
  }
  const pid = await gsc.save("dev-project", { siteUrl: "sc-domain:a.io", startDate: "2026-10-21", endDate: "2026-11-17", pulledAt: "2026-11-17T12:00:00.000Z", queries: [{ key: "q one", clicks: 3, impressions: 90, ctr: 0.03, position: 4 }], pages: [], sitemaps: [], inspections: [] });
  await matches.replace("dev-project", pid, MATCH_METHOD, [{ query: "q one", promptId: ids[1], score: 1, method: MATCH_METHOD, matched: true }]);
  const routes = createSeoRoutes({ gsc, crawl: memCrawlStore(), internalToken: token, ...(withRoute ? { rankPrompts: (i) => rankPrompts({ ...i, gsc, vis, matches }) } : {}) }) as unknown as Route[];
  return (qs: string, headers: Record<string, string> = good) => {
    const r = routes.find((x) => x.method === "GET" && x.path === "/seo/prompt-research");
    return r ? r.handler(ctx(`http://agents/seo/prompt-research${qs}`, headers)).then(async (res) => ({ status: res.status, body: (await res.json()) as any })) : undefined;
  };
}

describe("GET /seo/prompt-research", () => {
  it("is not registered without the rankPrompts dep", async () => {
    expect(await setup(2, false).then((g) => g(""))).toBeUndefined();
  });
  it("refuses callers without the token or identity", async () => {
    const get = await setup();
    expect((await get("", {}))!.status).toBe(403);
    expect((await get("", { ...good, authorization: "Bearer nope" }))!.status).toBe(403);
  });
  it("rejects days that are not a whole number in 1..480", async () => {
    const get = await setup();
    for (const d of ["0", "abc", "481", "1.5"]) expect((await get(`?days=${d}`))!.status).toBe(400);
  });
  it("returns the ranked prompts for the caller's own project", async () => {
    const get = await setup();
    const r = (await get("?days=28"))!;
    expect(r.status).toBe(200);
    expect(r.body.ranked.map((x: any) => x.text)).toEqual(["prompt 1", "prompt 0"]);
    expect(r.body.ranked[0]).toMatchObject({ rank: 1, impressions: 90, signal: "search_console" });
  });
  it("returns at most 200 rows", async () => {
    const get = await setup(205);
    expect((await get(""))!.body.ranked).toHaveLength(200);
  });
});
