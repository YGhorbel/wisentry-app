import { generateKeyPairSync } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { memoryLeases } from "../src/lease";
import type { GscTransport } from "../src/seo/gsc/auth";
import { GA4_LEASE, runGa4Pull } from "../src/traffic/ga4/run";
import { memGa4Store } from "../src/traffic/ga4/store";
import { memCrawlerStore } from "../src/traffic/logs/store";
import { createTrafficRoutes, MAX_LOG_BYTES } from "../src/traffic/routes";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const keyJson = JSON.stringify({ client_email: "svc@p.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString() });
const env = { GA4_KEY_FILE: "/k.json", GA4_PROPERTY_ID: "123456" };
const NOW = new Date("2026-11-17T10:00:00Z");

let calls = 0;
const transport: GscTransport = async (req) => {
  calls++;
  if (req.url.includes("oauth2")) return { status: 200, body: JSON.stringify({ access_token: "tok", expires_in: 3600 }) };
  return { status: 200, body: JSON.stringify({ rows: [], metadata: {} }) };
};
const mk = (over: Record<string, unknown> = {}) => ({ env, readFile: () => keyJson, transport, store: memGa4Store(), leases: memoryLeases(), clock: () => NOW, ...over });

beforeEach(() => { calls = 0; });

describe("runGa4Pull", () => {
  it("is not_configured without the key, before any lease or call", async () => {
    const leases = memoryLeases();
    const out = await runGa4Pull(mk({ env: {}, leases }), { projectId: "p1" });
    expect(out).toMatchObject({ status: "not_configured" });
    expect(calls).toBe(0);
    expect(await leases.acquire("p1", GA4_LEASE, "x", 1000, NOW)).toBe(true);
  });
  it("is not_configured without the property id", async () => {
    expect(await runGa4Pull(mk({ env: { GA4_KEY_FILE: "/k.json" } }), { projectId: "p1" })).toMatchObject({ status: "not_configured" });
  });
  it("refuses a second run while the lease is held", async () => {
    const leases = memoryLeases();
    await leases.acquire("p1", GA4_LEASE, "other", 60_000, NOW);
    expect(await runGa4Pull(mk({ leases }), { projectId: "p1" })).toEqual({ status: "busy" });
    expect(calls).toBe(0);
  });
  it("pulls once, then a second run the same UTC day is a no-op", async () => {
    const d = mk();
    expect(await runGa4Pull(d, { projectId: "p1" })).toMatchObject({ status: "ok", startDate: "2026-11-10", endDate: "2026-11-16" });
    const after = calls;
    expect(after).toBeGreaterThan(0);
    expect(await runGa4Pull(d, { projectId: "p1" })).toEqual({ status: "skipped", reason: "already pulled today" });
    expect(calls).toBe(after);
  });
  it("pulls again the next day", async () => {
    const d = mk();
    await runGa4Pull(d, { projectId: "p1" });
    expect(await runGa4Pull({ ...d, clock: () => new Date("2026-11-18T10:00:00Z") }, { projectId: "p1" })).toMatchObject({ status: "ok" });
  });
  it("reports a failed pull as error without Google's body", async () => {
    const bad: GscTransport = async () => ({ status: 500, body: "secret-body" });
    const out = await runGa4Pull(mk({ transport: bad }), { projectId: "p1" });
    expect(out.status).toBe("error");
    expect(JSON.stringify(out)).not.toContain("secret-body");
  });
});

const token = "t".repeat(32);
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project" };
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
function ctx(url: string, headers: Record<string, string>, body?: BodyInit | null) {
  const h = new Headers(headers);
  const init = { method: "POST", headers: h, body: body ?? undefined, ...(body instanceof ReadableStream ? { duplex: "half" } : {}) } as RequestInit;
  // A forged content-length is a forbidden header on a real Request, so the declared size is read from this map instead.
  const raw = new Request(url, init);
  return { req: { header: (n: string) => h.get(n) ?? undefined, url, raw, json: () => raw.json() }, json: (b: unknown, status = 200) => Response.json(b, { status }) };
}
const LINE = '1.2.3.4 - - [16/Nov/2026:10:00:00 +0000] "GET /a HTTP/1.1" 200 5 "-" "Mozilla/5.0 (compatible; GPTBot/1.1; +https://openai.com/gptbot)"\n';
const URL_LOGS = "http://agents/traffic/logs?format=combined";

describe("traffic routes", () => {
  let routes: Route[];
  let crawler: ReturnType<typeof memCrawlerStore>;
  let pulls: unknown[];
  beforeEach(() => {
    crawler = memCrawlerStore();
    pulls = [];
    routes = createTrafficRoutes({
      internalToken: token, crawler, ranges: {},
      pullGa4: async (i) => { pulls.push(i); return { status: "ok" } as never; },
    }) as unknown as Route[];
  });
  const find = (p: string) => routes.find((r) => r.path === p)!;
  const stored = async (p = "dev-project") => (await crawler.list(p, "2026-11-01", "2026-11-30")).reduce((n, r) => n + (r.kind === "crawler" ? r.claimed + r.verified : 0), 0);

  it("registers both routes as POST", () => {
    expect(routes.map((r) => `${r.method} ${r.path}`).sort()).toEqual(["POST /traffic/ga4/pull", "POST /traffic/logs"]);
  });
  it("GA4 pull answers 403 without the token and never runs", async () => {
    expect((await find("/traffic/ga4/pull").handler(ctx("http://agents/traffic/ga4/pull", {}))).status).toBe(403);
    expect(pulls).toHaveLength(0);
  });
  it("GA4 pull uses the project from the identity, never from the body", async () => {
    const res = await find("/traffic/ga4/pull").handler(ctx("http://agents/traffic/ga4/pull", good, JSON.stringify({ projectId: "other" })));
    expect(res.status).toBe(200);
    expect(pulls).toEqual([{ projectId: "dev-project" }]);
  });
  it("GA4 pull maps busy to 409 and error to 502", async () => {
    for (const [status, code] of [["busy", 409], ["error", 502]] as const) {
      const r = createTrafficRoutes({ internalToken: token, crawler, ranges: {}, pullGa4: async () => ({ status }) as never }) as unknown as Route[];
      expect((await r.find((x) => x.path === "/traffic/ga4/pull")!.handler(ctx("http://agents/traffic/ga4/pull", good))).status).toBe(code);
    }
  });
  it("log upload answers 403 without the token", async () => {
    expect((await find("/traffic/logs").handler(ctx(URL_LOGS, {}, LINE))).status).toBe(403);
  });
  it("log upload counts AI hits for the caller's project and returns counts only", async () => {
    const res = await find("/traffic/logs").handler(ctx(URL_LOGS, good, LINE + LINE));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { stats: { aiHits: number } };
    expect(body.stats.aiHits).toBe(2);
    expect(JSON.stringify(body)).not.toContain("1.2.3.4");
    expect(await stored()).toBe(2);
    expect(await stored("other")).toBe(0);
  });
  it("rejects an unknown format with 400", async () => {
    expect((await find("/traffic/logs").handler(ctx("http://agents/traffic/logs?format=xml", good, LINE))).status).toBe(400);
  });
  it("rejects an upload with no recognisable lines with 422 and echoes none of it", async () => {
    const res = await find("/traffic/logs").handler(ctx(URL_LOGS, good, "garbage\nmore garbage\n"));
    expect(res.status).toBe(422);
    expect(JSON.stringify(await res.json())).not.toContain("garbage");
  });
  it("rejects an empty body with 400", async () => {
    expect((await find("/traffic/logs").handler(ctx(URL_LOGS, good, ""))).status).toBe(400);
  });
  it("rejects a declared oversize upload with 413 before reading it", async () => {
    const c = ctx(URL_LOGS, good, LINE);
    const h = c.req.header;
    c.req.header = (n: string) => (n.toLowerCase() === "content-length" ? String(MAX_LOG_BYTES + 1) : h(n));
    expect((await find("/traffic/logs").handler(c)).status).toBe(413);
    expect(await stored()).toBe(0);
  });
  it("rejects a chunked oversize upload with 413 and stores nothing", async () => {
    const chunk = new TextEncoder().encode(LINE.repeat(1000));
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({ pull(c) { if (sent > MAX_LOG_BYTES + chunk.length) return c.close(); sent += chunk.length; c.enqueue(chunk); } });
    expect((await find("/traffic/logs").handler(ctx(URL_LOGS, good, stream))).status).toBe(413);
    expect(await stored()).toBe(0);
  });
});
