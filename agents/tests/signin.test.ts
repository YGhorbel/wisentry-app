import { createHash } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { InMemoryStore } from "@mastra/core/storage";
import { createHonoServer } from "@mastra/deployer/server";
import { buildMastra } from "../src/mastra/factory";
import { mockModel } from "./helpers/mock-model";
import { createAccessMiddleware } from "../src/projects/access";
import { deleteProjectData } from "../src/privacy/delete";
import { memoryProjectStore, pgProjectStore, type ProjectStore } from "../src/projects/store";
import { createSigninRoutes, LINK_TTL_MS, MAX_OPEN_LINKS } from "../src/signin/routes";
import { memorySigninStore, pgSigninStore, type SigninStore } from "../src/signin/store";

const token = "t".repeat(32);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const rid = () => Math.random().toString(36).slice(2, 10);

function contract(name: string, make: () => { store: SigninStore; email: string }) {
  describe(name, () => {
    const now = new Date("2026-11-19T10:00:00Z");
    const later = (ms: number) => new Date(now.getTime() + ms);
    it("a token is spent once, and only before it expires", async () => {
      const { store, email } = make();
      const h = sha(`a-${rid()}`), h2 = sha(`b-${rid()}`);
      expect(await store.addToken({ email, hash: h, expiresAt: later(60_000), now, maxOpen: 5 })).toBe(true);
      expect(await store.addToken({ email, hash: h2, expiresAt: later(60_000), now, maxOpen: 5 })).toBe(true);
      expect(await store.spend(h, later(1000))).toBe(email);
      expect(await store.spend(h, later(2000))).toBeNull();
      expect(await store.spend(h2, later(61_000))).toBeNull();
      expect(await store.spend(sha("never stored"), now)).toBeNull();
    });
    it("refuses a new token once the open ones reach the cap, and spending all frees it", async () => {
      const { store, email } = make();
      for (let i = 0; i < 2; i++) expect(await store.addToken({ email, hash: sha(`${i}-${rid()}`), expiresAt: later(60_000), now, maxOpen: 2 })).toBe(true);
      const extra = sha(`x-${rid()}`);
      expect(await store.addToken({ email, hash: extra, expiresAt: later(60_000), now, maxOpen: 2 })).toBe(false);
      expect(await store.spend(extra, now)).toBeNull();
      await store.spendAll(email, now);
      expect(await store.addToken({ email, hash: extra, expiresAt: later(60_000), now, maxOpen: 2 })).toBe(true);
    });
    it("one user per email: the first id wins", async () => {
      const { store, email } = make();
      const uid = () => `u_${(rid() + rid() + rid()).slice(0, 22).padEnd(22, "x")}`; // app.users.id is u_ + 22 chars
      const a = uid();
      expect(await store.userFor(email, a)).toBe(a);
      expect(await store.userFor(email, uid())).toBe(a);
      expect(await store.userFor(`other-${email}`, uid())).not.toBe(a);
      // A8: the digest reads the verified account email back by user id, never from the project
      expect(await store.emailOf(a)).toBe(email);
      expect(await store.emailOf(uid())).toBeUndefined();
    });
  });
}
contract("memory sign-in store", () => ({ store: memorySigninStore(), email: `t-${rid()}@example.test` }));
const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
const emails: string[] = [];
describe.skipIf(!pool)("postgres sign-in store (needs DATABASE_URL and the migrated schema)", () => {
  contract("pg", () => { const email = `t-${rid()}@example.test`; emails.push(email, `other-${email}`); return { store: pgSigninStore(pool!), email }; });
  describe("open-link cap and expiry in the table (D3b)", () => {
    const now = new Date("2026-11-19T10:00:00Z");
    const at = (ms: number) => new Date(now.getTime() + ms);
    const fresh = () => { const email = `cap-${rid()}@example.test`; emails.push(email); return email; };
    const rows = async (email: string) => (await pool!.query("SELECT token_hash, used_at FROM app.login_tokens WHERE email = $1", [email])).rows as Array<{ token_hash: string; used_at: Date | null }>;
    it(`stores ${MAX_OPEN_LINKS} open links per email, refuses the next without writing it, and does not count another email`, async () => {
      const store = pgSigninStore(pool!), email = fresh(), other = fresh();
      const add = (e: string, h: string, t = now) => store.addToken({ email: e, hash: h, expiresAt: new Date(t.getTime() + LINK_TTL_MS), now: t, maxOpen: MAX_OPEN_LINKS });
      const hashes = Array.from({ length: MAX_OPEN_LINKS }, (_, i) => sha(`cap-${i}-${rid()}`));
      for (const h of hashes) expect(await add(email, h)).toBe(true);
      const sixth = sha(`cap-6-${rid()}`);
      expect(await add(email, sixth)).toBe(false);
      expect((await rows(email)).map((r) => r.token_hash).sort()).toEqual([...hashes].sort());
      expect(await add(other, sha(`other-${rid()}`))).toBe(true);
      expect(await store.spend(hashes[0]!, at(1000))).toBe(email); // one spent frees one place
      expect(await add(email, sixth, at(2000))).toBe(true);
      expect(await add(email, sha(`cap-7-${rid()}`), at(3000))).toBe(false);
    });
    it("an expired link cannot be spent, no longer counts toward the cap, and is cleared on the next link", async () => {
      const store = pgSigninStore(pool!), email = fresh();
      const old = Array.from({ length: MAX_OPEN_LINKS }, (_, i) => sha(`exp-${i}-${rid()}`));
      for (const h of old) expect(await store.addToken({ email, hash: h, expiresAt: at(LINK_TTL_MS), now, maxOpen: MAX_OPEN_LINKS })).toBe(true);
      const after = at(LINK_TTL_MS); // expires_at <= now is expired
      expect(await store.spend(old[0]!, after)).toBeNull();
      expect((await rows(email)).every((r) => r.used_at === null)).toBe(true); // a refused spend writes nothing
      const next = sha(`exp-next-${rid()}`);
      expect(await store.addToken({ email, hash: next, expiresAt: new Date(after.getTime() + LINK_TTL_MS), now: after, maxOpen: MAX_OPEN_LINKS })).toBe(true);
      expect((await rows(email)).map((r) => r.token_hash)).toEqual([next]);
      expect(await store.spend(next, new Date(after.getTime() + 1000))).toBe(email);
    });
  });
  it("a session stops being active once its project is deleted (D3b)", async () => {
    const email = `del-${rid()}@example.test`; emails.push(email);
    const store = pgSigninStore(pool!), projects = pgProjectStore(pool!);
    const userId = await store.userFor(email, `u_${(rid() + rid() + rid()).slice(0, 22).padEnd(22, "x")}`);
    await projects.claim(`proj-${userId}`, userId);
    const call = caller(createSigninRoutes({ store, projects, internalToken: token }) as unknown as Route[]);
    expect((await call("/auth/session", { userId })).body).toEqual({ active: true });
    await deleteProjectData(pool!, `proj-${userId}`);
    expect((await call("/auth/session", { userId })).body).toEqual({ active: false });
  });
  afterAll(async () => {
    await pool!.query("DELETE FROM app.login_tokens WHERE email = ANY($1)", [emails]);
    await pool!.query("DELETE FROM app.users WHERE email = ANY($1)", [emails]);
    await pool!.end();
  });
});

type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const caller = (routes: Route[]) => async (path: string, body: unknown, auth: string | null = `Bearer ${token}`) => {
  const r = routes.find((x) => x.path === path)!;
  const h = new Headers(auth ? { authorization: auth } : {});
  const res = await r.handler({ req: { header: (n: string) => h.get(n) ?? undefined, json: async () => body }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
function mk(start = new Date("2026-11-19T10:00:00Z"), projects: ProjectStore = memoryProjectStore()) {
  const store = memorySigninStore();
  let now = start;
  const call = caller(createSigninRoutes({ store, projects, internalToken: token, now: () => now }) as unknown as Route[]);
  return { store, projects, call, advance: (ms: number) => { now = new Date(now.getTime() + ms); } };
}

describe("sign-in routes", () => {
  it("are only for the gateway: no internal token is a 403", async () => {
    const { call } = mk();
    expect((await call("/auth/link", { email: "a@example.test" }, null)).status).toBe(403);
    expect((await call("/auth/link", { email: "a@example.test" }, "Bearer wrong")).status).toBe(403);
    expect((await call("/auth/redeem", { token: "x" }, null)).status).toBe(403);
  });
  it("refuse a bad email or token shape", async () => {
    const { call } = mk();
    for (const email of ["", "not-an-email", `${"a".repeat(250)}@example.test`, 5]) expect((await call("/auth/link", { email })).status).toBe(400);
    expect((await call("/auth/link", { email: "a@example.test", extra: 1 })).status).toBe(400);
    for (const t of ["", "short", "a".repeat(44), "a".repeat(42) + "!"]) expect((await call("/auth/redeem", { token: t })).status).toBe(400);
  });
  it("a link holds a 32-byte token, and the store keeps only its hash", async () => {
    const { call, store } = mk();
    const r = await call("/auth/link", { email: "  Founder@Example.TEST " });
    expect(r.status).toBe(200);
    expect(r.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new Date(String(r.body.expiresAt)).getTime() - new Date("2026-11-19T10:00:00Z").getTime()).toBe(LINK_TTL_MS);
    expect(JSON.stringify((store as unknown as { dump(): unknown }).dump())).not.toContain(String(r.body.token));
    expect(JSON.stringify((store as unknown as { dump(): unknown }).dump())).toContain(sha(String(r.body.token)));
  });
  it("redeeming signs the founder in to their own project, once", async () => {
    const { call, projects } = mk();
    const { body } = await call("/auth/link", { email: "founder@example.test" });
    const r = await call("/auth/redeem", { token: body.token });
    expect(r.status).toBe(200);
    expect(r.body.userId).toMatch(/^u_[A-Za-z0-9_-]{22}$/);
    expect(r.body.projectId).toBe(`proj-${r.body.userId}`);
    expect(await projects.owner(String(r.body.projectId))).toBe(r.body.userId);
    expect((await call("/auth/redeem", { token: body.token })).status).toBe(400);
  });
  it("the same email is the same user; signing in spends the other open links", async () => {
    const { call } = mk();
    const a = (await call("/auth/link", { email: "founder@example.test" })).body.token;
    const b = (await call("/auth/link", { email: "FOUNDER@example.test" })).body.token;
    const first = await call("/auth/redeem", { token: a });
    expect((await call("/auth/redeem", { token: b })).status).toBe(400);
    const c = (await call("/auth/link", { email: "founder@example.test" })).body.token;
    expect((await call("/auth/redeem", { token: c })).body.userId).toBe(first.body.userId);
  });
  it("a link expires after 15 minutes", async () => {
    const { call, advance } = mk();
    const t = (await call("/auth/link", { email: "founder@example.test" })).body.token;
    advance(LINK_TTL_MS + 1);
    expect((await call("/auth/redeem", { token: t })).status).toBe(400);
  });
  it("caps the open links per email", async () => {
    const { call } = mk();
    for (let i = 0; i < MAX_OPEN_LINKS; i++) expect((await call("/auth/link", { email: "founder@example.test" })).status).toBe(200);
    expect((await call("/auth/link", { email: "founder@example.test" })).status).toBe(429);
    expect((await call("/auth/link", { email: "other@example.test" })).status).toBe(200);
  });
  it("/auth/session: a signed-in founder stays active until their project is deleted, then is refused (D3b)", async () => {
    const deleted = new Set<string>(), base = memoryProjectStore();
    const projects: ProjectStore = { ...base, owner: async (p) => (deleted.has(p) ? undefined : base.owner(p)) };
    const { call } = mk(undefined, projects);
    const { userId, projectId } = (await call("/auth/redeem", { token: (await call("/auth/link", { email: "founder@example.test" })).body.token })).body as { userId: string; projectId: string };
    expect(await call("/auth/session", { userId })).toEqual({ status: 200, body: { active: true } });
    deleted.add(projectId);
    expect(await call("/auth/session", { userId })).toEqual({ status: 200, body: { active: false } });
  });
  it("/auth/session: an unknown user is not active, even when a project carries their id", async () => {
    const { call, projects } = mk();
    const ghost = "u_GGGGGGGGGGGGGGGGGGGGGG";
    expect(await call("/auth/session", { userId: ghost })).toEqual({ status: 200, body: { active: false } });
    await projects.claim(`proj-${ghost}`, ghost);
    expect(await call("/auth/session", { userId: ghost })).toEqual({ status: 200, body: { active: false } });
  });
  it("/auth/session is for the gateway only and takes exactly one sign-in user id", async () => {
    const { call } = mk();
    expect((await call("/auth/session", { userId: "u_AAAAAAAAAAAAAAAAAAAAAA" }, null)).status).toBe(403);
    expect((await call("/auth/session", { userId: "u_AAAAAAAAAAAAAAAAAAAAAA" }, "Bearer wrong")).status).toBe(403);
    for (const body of [{}, { userId: "dev-user" }, { userId: "u_short" }, { userId: "u_AAAAAAAAAAAAAAAAAAAAAA", extra: 1 }, null]) expect((await call("/auth/session", body)).status).toBe(400);
  });
  it("two founders get two projects, and one cannot reach the other's", async () => {
    const { call, projects } = mk();
    const redeem = async (email: string) => (await call("/auth/redeem", { token: (await call("/auth/link", { email })).body.token })).body as { userId: string; projectId: string };
    const a = await redeem("a@example.test"), b = await redeem("b@example.test");
    expect(a.userId).not.toBe(b.userId); expect(a.projectId).not.toBe(b.projectId);
    const mw = createAccessMiddleware({ store: projects, internalToken: token, autoCreate: false, studio: false });
    const h = (u: string, p: string) => new Headers({ authorization: `Bearer ${token}`, "x-wisentry-user": u, "x-wisentry-project": p });
    const hit = async (u: string, p: string) => { let reached = false; const hs = h(u, p); const res = await mw({ req: { url: "http://agents/onboarding/state", method: "GET", header: (n) => hs.get(n) ?? undefined }, json: (x, s = 200) => Response.json(x, { status: s }) }, async () => { reached = true; }); return { reached, status: res?.status }; };
    expect(await hit(a.userId, a.projectId)).toEqual({ reached: true, status: undefined });
    expect(await hit(b.userId, a.projectId)).toEqual({ reached: false, status: 404 });
  });
});

describe("sign-in on the Mastra server (in process, no network)", () => {
  it("the routes are mounted behind the server's token auth, and the access middleware lets them through", async () => {
    const projects = memoryProjectStore();
    const mastra = buildMastra({ storage: new InMemoryStore() as never, model: mockModel("ok").model, internalToken: token, access: { store: projects, autoCreate: false }, signin: { routes: createSigninRoutes({ store: memorySigninStore(), projects, internalToken: token }) } });
    const app = await createHonoServer(mastra, { tools: {}, isDev: false, studio: false });
    const post = (path: string, body: unknown, auth = true) => app.request(path, { method: "POST", headers: { "content-type": "application/json", ...(auth ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    expect((await post("/auth/link", { email: "a@example.test" }, false)).status).toBe(401);
    const link = (await (await post("/auth/link", { email: "a@example.test" })).json()) as { token: string };
    const res = await post("/auth/redeem", { token: link.token });
    expect(res.status).toBe(200);
    const { userId, projectId } = (await res.json()) as { userId: string; projectId: string };
    expect(await projects.owner(projectId)).toBe(userId);
  });
});
