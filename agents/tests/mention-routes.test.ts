import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { InMemoryStore } from "@mastra/core/storage";
import { createHonoServer } from "@mastra/deployer/server";
import { buildMastra } from "../src/mastra/factory";
import { memoryProjectStore } from "../src/projects/store";
import { mockModel } from "./helpers/mock-model";
import { createMentionRoutes, memoryMentionReader, pgMentionReader, type MentionReader } from "../src/listener/mentions";
import { newPostId, type Post, type Signal } from "../src/listener/post";
import { pgListenerStore } from "../src/listener/store-pg";
import { START_ROUTES } from "../src/projects/access";

const token = "t".repeat(32);
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const T0 = Date.parse("2026-11-18T06:00:00Z");
const post = (p: string, ext: string, over: Partial<Post> = {}): Post => ({
  id: newPostId(), projectId: p, source: "linkup:forum", externalId: ext, url: `https://forum.example/t/${ext}`, urlHash: `u-${ext}`, textHash: `t-${ext}`,
  nearHash: "0000000000000000", kind: "mention", title: `Thread ${ext}`, language: "en", threadType: "thread", ageBasis: "source",
  postedAt: "2026-11-17T10:00:00.000Z", firstSeenAt: new Date(T0).toISOString(), ...over,
});
const signal = (p: Post, over: Partial<Signal> = {}): Signal => ({
  projectId: p.projectId, postId: p.id, label: "complaint", intentStrength: "medium", fit: true, reason: "secret reason text", model: "fake", cacheKey: `k-${p.id}`, ...over,
});

function routesFor(reader: MentionReader) {
  const routes = createMentionRoutes({ reader, internalToken: token }) as unknown as Route[];
  return async (project: string, query = "", auth = true) => {
    const h = new Headers(auth ? { authorization: `Bearer ${token}`, "x-wisentry-user": "alice", "x-wisentry-project": project } : {});
    const c = { req: { url: `http://x/monitor/mentions${query}`, header: (n: string) => h.get(n) ?? undefined }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) };
    const r = routes.find((x) => x.method === "GET" && x.path === "/monitor/mentions")!;
    const res = await r.handler(c);
    return { status: res.status, body: await res.json() };
  };
}

function contract(name: string, make: () => Promise<{ reader: MentionReader; seed: (posts: Post[], signals: Signal[]) => Promise<void>; a: string; b: string }>) {
  describe(name, () => {
    it("lists the project's newest Listener posts first, with their label, and nobody else's", async () => {
      const { reader, seed, a, b } = await make();
      const old = post(a, "old", { firstSeenAt: new Date(T0 - 86_400_000).toISOString(), source: "linkup:review", community: "reviews.example" });
      const fresh = post(a, "new");
      const other = post(b, "other");
      await seed([old, fresh, other], [signal(fresh)]);
      const list = await reader.recent(a, 10);
      expect(list.map((m) => m.id)).toEqual([fresh.id, old.id]);
      expect(list[0]).toEqual({ id: fresh.id, source: "linkup:forum", kind: "mention", title: "Thread new", url: "https://forum.example/t/new", postedAt: "2026-11-17T10:00:00.000Z", firstSeenAt: fresh.firstSeenAt, label: "complaint", intentStrength: "medium" });
      expect(list[1]).toMatchObject({ community: "reviews.example" });
      expect(list[1]).not.toHaveProperty("label");
      expect((await reader.recent(b, 10)).map((m) => m.id)).toEqual([other.id]);
      expect(await reader.recent(a, 1)).toHaveLength(1);
    });
  });
}

contract("mention reader (memory)", async () => {
  const posts: Post[] = [], signals: Signal[] = [];
  return { reader: memoryMentionReader(posts, signals), seed: async (p, s) => { posts.push(...p); signals.push(...s); }, a: "proj-a", b: "proj-b" };
});

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
const created: string[] = [];
describe.skipIf(!pool)("postgres mention reader (needs DATABASE_URL and the migrated schema)", () => {
  afterAll(async () => {
    for (const t of ["listener_signals", "listener_posts"]) await pool!.query(`DELETE FROM app.${t} WHERE project_id = ANY($1)`, [created]);
    await pool!.end();
  });
  contract("mention reader (postgres)", async () => {
    const a = `mnt-a-${Math.random().toString(36).slice(2, 10)}`, b = `mnt-b-${Math.random().toString(36).slice(2, 10)}`;
    created.push(a, b);
    const store = pgListenerStore(pool!);
    return { reader: pgMentionReader(pool!), seed: async (p, s) => { await store.insertPosts(p); for (const x of s) await store.saveSignal(x); }, a, b };
  });
});

describe("GET /monitor/mentions", () => {
  it("returns the project's mentions, newest first, without the classifier's reason", async () => {
    const a = post("proj-a", "one");
    const call = routesFor(memoryMentionReader([a, post("proj-b", "two")], [signal(a)]));
    const r = await call("proj-a");
    expect(r.status).toBe(200);
    expect(r.body.mentions).toHaveLength(1);
    expect(r.body.mentions[0]).toMatchObject({ id: a.id, source: "linkup:forum", title: "Thread one", label: "complaint" });
    expect(JSON.stringify(r.body)).not.toContain("secret reason text");
    expect((await call("proj-c")).body).toEqual({ mentions: [] });
  });
  it("refuses a caller without the gateway token and a bad limit", async () => {
    const call = routesFor(memoryMentionReader([], []));
    expect((await call("proj-a", "", false)).status).toBe(403);
    expect((await call("proj-a", "?limit=0")).status).toBe(400);
    expect((await call("proj-a", "?limit=abc")).status).toBe(400);
    expect((await call("proj-a", "?limit=201")).status).toBe(400);
  });
  it("a failing read is a 503 with no detail", async () => {
    const call = routesFor({ recent: async () => { throw new Error("db down with secret"); } });
    const r = await call("proj-a");
    expect(r).toEqual({ status: 503, body: { error: "Unavailable" } });
  });
  it("is a read: it starts no run, so it needs no consent entry", () => {
    expect(START_ROUTES.some((r) => r.path.test("/monitor/mentions"))).toBe(false);
  });
});

describe("mentions on the Mastra server (in process, no network)", () => {
  it("the route is mounted behind token auth and the owner check, and needs no consent", async () => {
    const projects = memoryProjectStore();
    await projects.claim("proj-a", "alice");
    const a = post("proj-a", "mounted");
    const mastra = buildMastra({ storage: new InMemoryStore() as never, model: mockModel("ok").model, internalToken: token, access: { store: projects, autoCreate: false }, mentions: { routes: createMentionRoutes({ reader: memoryMentionReader([a], []), internalToken: token }) } });
    const app = await createHonoServer(mastra, { tools: {}, isDev: false, studio: false });
    const get = (user: string, auth = true) => app.request("/monitor/mentions?limit=5", { headers: { ...(auth ? { authorization: `Bearer ${token}` } : {}), "x-wisentry-user": user, "x-wisentry-project": "proj-a" } });
    expect((await get("alice", false)).status).toBe(401);
    expect((await get("mallory")).status).toBe(404);
    const res = await get("alice");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { mentions: Array<{ id: string }> }).mentions.map((m) => m.id)).toEqual([a.id]);
  });
});
