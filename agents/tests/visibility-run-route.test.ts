import { describe, expect, it } from "vitest";
import { memoryLeases } from "../src/lease";
import { createVisibilityRunRoute } from "../src/visibility/run-route";
import type { VisRunDeps } from "../src/visibility/run";
import { promptHash } from "../src/visibility/seed";
import { memoryVisStore } from "../src/visibility/store-memory";
import { stubTarget } from "../src/visibility/target-stub";
import { newEntityId, newPromptId } from "../src/visibility/types";

const token = "t".repeat(32);
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project" };
type Route = { handler: (c: unknown) => Promise<Response> };
const ctx = (url: string, headers: Record<string, string>) => {
  const h = new Headers(headers);
  return { req: { header: (n: string) => h.get(n) ?? undefined, raw: new Request(url, { method: "POST", headers: h }) }, json: (b: unknown, status = 200) => Response.json(b, { status }) };
};
async function build(over: { paused?: boolean } = {}) {
  const store = memoryVisStore();
  await store.saveSettings({ ...(await store.getSettings("dev-project")), engines: ["chatgpt"], paused: over.paused ?? false });
  await store.saveEntity({ id: newEntityId(), projectId: "dev-project", kind: "brand", name: "Lumen", domains: [], aliases: [], entityKey: "lumen", source: "brief", enabled: true });
  await store.savePrompt({ id: newPromptId(), projectId: "dev-project", text: "best serum for me", textHash: promptHash("best serum for me"), tags: [], systemTags: [], source: "brief", enabled: true });
  // "paid" stands for a non-stub engine: same fake answers, its own id and a price.
  const target = (x: string) => (x === "paid" ? { ...stubTarget(x), id: "paid", price: { typicalUsd: 0.01, worstUsd: 0.02 } } : stubTarget(x));
  const run: VisRunDeps = { store, leases: memoryLeases(), clock: () => new Date("2026-11-11T07:00:00Z"), runType: "dev", resolveTargets: (e) => ({ targets: e.map(target), skipped: {} }) };
  const started: (() => Promise<unknown>)[] = [];
  const route = createVisibilityRunRoute({ run, internalToken: token, start: (job) => { started.push(job); } }) as unknown as Route;
  return { route, started, store };
}
const switchEngines = async (store: ReturnType<typeof memoryVisStore>, engines: string[]) =>
  store.saveSettings({ ...(await store.getSettings("dev-project")), engines });
const call = async (route: Route, url: string, headers: Record<string, string> = good) => {
  const res = await route.handler(ctx(url, headers));
  return { status: res.status, body: (await res.json()) as any };
};

describe("POST /visibility/run", () => {
  it("refuses callers without the gateway token and identity", async () => {
    const { route } = await build();
    expect((await call(route, "http://agents/visibility/run", {})).status).toBe(403);
    expect((await call(route, "http://agents/visibility/run", { ...good, authorization: "Bearer nope" })).status).toBe(403);
  });
  it("returns the quote and starts nothing without confirm", async () => {
    const { route, started } = await build();
    const r = await call(route, "http://agents/visibility/run");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ started: false, quote: { usd: 0, jobs: 1, runType: "dev", targets: ["stub"] } });
    expect(started).toHaveLength(0);
    expect(JSON.stringify(r.body)).not.toContain("best serum");
  });
  it("starts the run with confirm=1 and the run then stores its answer", async () => {
    const { route, started, store } = await build();
    const q = await call(route, "http://agents/visibility/run");
    const r = await call(route, `http://agents/visibility/run?confirm=1&quote=${q.body.quote.fingerprint}`);
    expect(r.status).toBe(202);
    expect(started).toHaveLength(1);
    await started[0]();
    expect(await store.readAnswers("dev-project", { fromDay: "2026-11-01", limit: 5 })).toHaveLength(1);
  });
  it("answers 409 with the reason when the run cannot start", async () => {
    const { route, started } = await build({ paused: true });
    const r = await call(route, "http://agents/visibility/run?confirm=1");
    expect(r.status).toBe(409);
    expect(r.body.error).toBe("paused");
    expect(started).toHaveLength(0);
  });
  it("gives each quote a fingerprint that changes with the engines and the cost", async () => {
    const { route, store } = await build();
    const a = (await call(route, "http://agents/visibility/run")).body.quote.fingerprint;
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect((await call(route, "http://agents/visibility/run")).body.quote.fingerprint).toBe(a);
    await switchEngines(store, ["chatgpt", "paid"]);
    expect((await call(route, "http://agents/visibility/run")).body.quote.fingerprint).not.toBe(a);
  });
  it("refuses a confirm with 409 quote_changed, starting nothing, when the engines changed after the quote", async () => {
    const { route, started, store } = await build();
    const q = await call(route, "http://agents/visibility/run");
    await switchEngines(store, ["paid"]);
    const r = await call(route, `http://agents/visibility/run?confirm=1&quote=${q.body.quote.fingerprint}`);
    expect(r.status).toBe(409);
    expect(r.body.error).toBe("quote_changed");
    expect(r.body.quote.targets).toEqual(["paid"]);
    expect(started).toHaveLength(0);
  });
  it("refuses a confirm without a fingerprint, or with a malformed one, and starts nothing", async () => {
    const { route, started } = await build();
    expect((await call(route, "http://agents/visibility/run?confirm=1")).status).toBe(400);
    expect((await call(route, "http://agents/visibility/run?confirm=1&quote=abc")).status).toBe(400);
    expect(started).toHaveLength(0);
  });
  it("stops a started run that would no longer match its quote, before it asks anything", async () => {
    const { route, started, store } = await build();
    const q = await call(route, "http://agents/visibility/run");
    expect((await call(route, `http://agents/visibility/run?confirm=1&quote=${q.body.quote.fingerprint}`)).status).toBe(202);
    await switchEngines(store, ["paid"]); // the engines change between the route's check and the run's own plan
    expect(await started[0]()).toMatchObject({ status: "capped", stopReason: "quote_changed" });
    expect(await store.readAnswers("dev-project", { fromDay: "2026-11-01", limit: 5 })).toHaveLength(0);
  });
  it("limits manual runs to 5 a minute per project", async () => {
    const { route } = await build();
    let last = 0;
    for (let i = 0; i < 6; i++) last = (await call(route, "http://agents/visibility/run")).status;
    expect(last).toBe(429);
  });
});
