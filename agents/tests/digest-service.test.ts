import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDigest, type DigestDeps } from "../src/digest/service";
import { createDigestRoutes } from "../src/digest/routes";
import { memoryDigestPrefStore } from "../src/digest/store";
import { memoryInboxStore } from "../src/inbox/store";
import { memoryMonitorStore } from "../src/monitor/run-store";
import { memoryProjectStore } from "../src/projects/store";
import { memorySigninStore } from "../src/signin/store";

const token = "t".repeat(32);
const now = new Date("2026-11-24T09:00:00Z");
const USER = `u_${"a".repeat(22)}`, OTHER = `u_${"b".repeat(22)}`;
const ACCOUNT = "founder@account.test", TYPED = "typed-into-project@elsewhere.test";
const IDEA = "a vegan dog food subscription for busy parents";

async function world() {
  const signin = memorySigninStore(), projects = memoryProjectStore(), inbox = memoryInboxStore(), monitor = memoryMonitorStore(), prefs = memoryDigestPrefStore();
  await signin.userFor(ACCOUNT, USER);
  await signin.userFor("other@account.test", OTHER);
  await projects.claim(`proj-${USER}`, USER);
  await projects.claim(`proj-${OTHER}`, OTHER);
  const deps: DigestDeps = { signin, projects, inbox, monitor, prefs, now: () => now };
  const openQuote = () => inbox.open({ projectId: `proj-${USER}`, gate: "quote", detail: { quoteUsd: 2, contact: TYPED, note: IDEA.slice(0, 40) }, resume: { kind: "none", actions: ["approve", "decline"] }, runKind: "insight", runId: "r1", now });
  return { deps, signin, projects, inbox, monitor, prefs, openQuote };
}

describe("buildDigest", () => {
  it("goes only to the verified account email, never to an address typed into the project", async () => {
    const w = await world();
    await w.openQuote();
    const r = await buildDigest(w.deps, { userId: USER, projectId: `proj-${USER}` });
    expect(r.status).toBe("ready");
    if (r.status !== "ready") return;
    expect(r.to).toBe(ACCOUNT);
    expect(r.counts).toEqual({ waiting: 1, alerts: 0 });
    expect(`${r.subject}${r.text}`).not.toContain(TYPED);
    expect(`${r.subject}${r.text}`).not.toContain(IDEA.slice(0, 20));
  });

  it("is empty when there is nothing to report, so nothing is sent", async () => {
    const w = await world();
    expect(await buildDigest(w.deps, { userId: USER, projectId: `proj-${USER}` })).toEqual({ status: "empty" });
  });

  it("reports opted_out once the owner opted out", async () => {
    const w = await world();
    await w.openQuote();
    await w.prefs.setOptOut(`proj-${USER}`, now);
    expect(await buildDigest(w.deps, { userId: USER, projectId: `proj-${USER}` })).toEqual({ status: "opted_out" });
  });

  it("has no account for a user without a verified email (the dev session)", async () => {
    const w = await world();
    await w.projects.claim("dev-project", "dev-user");
    expect(await buildDigest(w.deps, { userId: "dev-user", projectId: "dev-project" })).toEqual({ status: "no_account" });
  });

  it("refuses a project that is not the user's own sign-in project", async () => {
    const w = await world();
    expect(await buildDigest(w.deps, { userId: USER, projectId: `proj-${OTHER}` })).toEqual({ status: "no_account" });
    await w.projects.claim(`proj-u_${"c".repeat(22)}`, OTHER);
    expect(await buildDigest(w.deps, { userId: `u_${"c".repeat(22)}`, projectId: `proj-u_${"c".repeat(22)}` })).toEqual({ status: "no_account" });
  });
});

type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
function caller(deps: DigestDeps) {
  const routes = createDigestRoutes({ ...deps, internalToken: token }) as unknown as Route[];
  return async (path: string, body: unknown, id: { user?: string; project?: string; auth?: string } = {}) => {
    const h = new Headers({ authorization: id.auth ?? `Bearer ${token}`, "x-wisentry-user": id.user ?? USER, "x-wisentry-project": id.project ?? `proj-${USER}` });
    const c = { req: { url: `http://x${path}`, header: (n: string) => h.get(n) ?? undefined, json: async () => body }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) };
    const r = routes.find((x) => x.method === "POST" && x.path === path)!;
    const res = await r.handler(c);
    return { status: res.status, body: await res.json() };
  };
}

describe("digest routes", () => {
  afterEach(() => vi.restoreAllMocks());

  it("POST /digest/build returns the digest for the trusted identity", async () => {
    const w = await world();
    await w.openQuote();
    const r = await caller(w.deps)("/digest/build", {});
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: "ready", to: ACCOUNT, counts: { waiting: 1, alerts: 0 } });
  });

  it("refuses a body that names a recipient: the address is never taken from a request", async () => {
    const w = await world();
    await w.openQuote();
    const r = await caller(w.deps)("/digest/build", { to: TYPED });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).not.toContain(TYPED);
  });

  it("needs the internal token and identity headers", async () => {
    const w = await world();
    expect((await caller(w.deps)("/digest/build", {}, { auth: "Bearer nope" })).status).toBe(403);
    expect((await caller(w.deps)("/digest/opt-out", {}, { auth: "Bearer nope" })).status).toBe(403);
  });

  it("POST /digest/opt-out stops the next digest", async () => {
    const w = await world();
    await w.openQuote();
    const call = caller(w.deps);
    expect((await call("/digest/opt-out", {})).body).toEqual({ optedOut: true });
    expect((await call("/digest/build", {})).body).toEqual({ status: "opted_out" });
  });

  it("logs no email and no idea text when a store fails", async () => {
    const w = await world();
    const logs: string[] = [];
    for (const m of ["log", "info", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(" ")); });
    const broken: DigestDeps = { ...w.deps, signin: { ...w.signin, emailOf: async () => { throw new Error(`no row for ${ACCOUNT} ${IDEA}`); } } };
    await w.openQuote();
    const r = await caller(broken)("/digest/build", {});
    expect(r.status).toBe(503);
    expect(logs.length).toBeGreaterThan(0);
    for (const l of logs) { expect(l).not.toContain("@"); expect(l).not.toContain("vegan"); }
  });
});

describe("one sender only", () => {
  it("the agents digest code builds the mail and never sends it (the Next gateway's senderFor does)", () => {
    const dir = join(__dirname, "../src/digest");
    for (const f of readdirSync(dir)) {
      const src = readFileSync(join(dir, f), "utf8");
      for (const banned of [/\bfetch\(/, /nodemailer/i, /@aws-sdk/, /\bSES\b/i, /smtp/i, /mailpit/i, /sendMail|sendEmail/i]) expect(src, `${f} matches ${banned}`).not.toMatch(banned);
    }
  });
});
