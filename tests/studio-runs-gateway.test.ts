import { describe, expect, it, vi } from "vitest";
import { RunListSchema, RunRowSchema, formatRunSeconds, runFooterLine, toRunList, toRunRow, UpstreamRunDetailSchema, UpstreamRunListSchema } from "@/lib/studio";
import { handleStudio } from "@/server/agents/studio";

const config = { baseUrl: "http://agents", token: "t".repeat(32), timeoutMs: 1000 };
const dev = { DEPLOY_ENV: "development" };
const noLimit = { hit: () => true } as never;
const RUN = "3f1c2a90-7b1e-4c55-9d1a-0c2b8e5f6a71";
const req = (path = "runs", m = "GET") => new Request(`http://web/api/studio/${path}`, { method: m });
const d = (f: unknown, extra: object = {}) => ({ env: dev, config, fetchFn: f as typeof fetch, limiter: noLimit, ...extra });
const up = (body: unknown, status = 200) => vi.fn(async () => Response.json(body, { status }));
const calls = (f: ReturnType<typeof vi.fn>) => f.mock.calls as unknown as Array<[string, { method: string; headers: Record<string, string> }]>;

const summary = {
  runId: RUN, workflowId: "listener-workflow", runKind: "listener", trigger: "schedule", status: "success", stopReason: null, attempt: 1,
  startedAt: "2026-11-18T06:00:00.000Z", finishedAt: "2026-11-18T06:02:08.000Z", durationMs: 128_000, costUsd: 0.41, sources: 31, openItems: 0,
};
const list = { rows: [summary], month: "2026-11", spendUsd: 3.2, capUsd: 20 };
const step = (stepId: string, o: object = {}) => ({
  stepId, attempt: 1, status: "success", startedAt: "2026-11-18T06:00:00.000Z", endedAt: "2026-11-18T06:00:22.000Z", durationMs: 22_000, errorCode: null, ...o,
});
const detail = {
  run: { ...summary, parentRunId: null, moduleRunId: "lr_1", quoteUsd: 0.5, ceilingUsd: 1, counts: { sources: { linkup: 31 } } },
  steps: [step("search"), step("fetch", { status: "failed", endedAt: null, durationMs: null, errorCode: "FetchTimeout" })],
  cost: { usd: 0.41, inputTokens: 1200, outputTokens: 300, modelCalls: 3, pages: 12, paidCalls: 1 },
  inbox: [],
};

describe("H4 fields onto RunRow (H5)", () => {
  it("accepts the H4 shapes and refuses a stray field", () => {
    expect(UpstreamRunListSchema.safeParse(list).success).toBe(true);
    expect(UpstreamRunDetailSchema.safeParse(detail).success).toBe(true);
    expect(UpstreamRunListSchema.safeParse({ ...list, rows: [{ ...summary, email: "a@b.c" }] }).success).toBe(false);
    expect(UpstreamRunDetailSchema.safeParse({ ...detail, steps: [{ ...step("x"), message: "boom" }] }).success).toBe(false);
  });
  it("maps a summary to a row with ids, counts and times only", () => {
    expect(toRunRow(summary as never)).toEqual({
      id: RUN, startedAt: summary.startedAt, what: "listener-workflow · schedule", sources: 31, costUsd: 0.41, durationMs: 128_000, status: "ok", steps: [],
    });
  });
  it("maps every run status and keeps the stop reason id", () => {
    const st = (status: string, stopReason: string | null = null) => toRunRow({ ...summary, status, stopReason } as never);
    expect(st("success").status).toBe("ok");
    expect(st("failed", "provider_credit")).toMatchObject({ status: "failed", failure: "provider_credit" });
    expect(st("running").status).toBe("running");
    expect(st("suspended").status).toBe("waiting");
    expect(st("cancelled").status).toBe("stopped");
    expect(st("abandoned", "restart_abandoned")).toMatchObject({ status: "stopped", failure: "restart_abandoned" });
    expect(toRunRow({ ...summary, status: "running", finishedAt: null, durationMs: null } as never).durationMs).toBeNull();
  });
  it("maps steps with name, latency and error code", () => {
    const row = toRunRow(detail.run as never, detail.steps as never);
    expect(row.steps).toEqual([{ name: "search", ms: 22_000 }, { name: "fetch", ms: null, errorCode: "FetchTimeout" }]);
    expect(RunRowSchema.safeParse(row).success).toBe(true);
  });
  it("maps the list header and every row stays a valid RunRow", () => {
    const out = toRunList(list as never);
    expect(out).toEqual({ rows: [toRunRow(summary as never)], spendUsd: 3.2, capUsd: 20 });
    expect(RunListSchema.safeParse(out).success).toBe(true);
  });
  it("formats a run that has no duration yet", () => {
    expect(formatRunSeconds(null)).toBe("in progress");
    expect(runFooterLine({ sources: 2, costUsd: 0.01, durationMs: null })).toBe("2 sources, $0.01, in progress");
  });
});

describe("studio gateway kind runs (H5)", () => {
  it("forwards GET /studio/runs with the gateway's identity and returns mapped rows", async () => {
    const f = up(list);
    const forged = new Request("http://web/api/studio/runs", { headers: { "x-wisentry-project": "evil", authorization: "Bearer x" } });
    const r = await handleStudio(forged, ["runs"], d(f));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual(toRunList(list as never));
    const [url, init] = calls(f)[0]!;
    expect(url).toBe("http://agents/studio/runs");
    expect(init.method).toBe("GET");
    expect(init.headers["x-wisentry-project"]).toBe("dev-project");
    expect(init.headers["x-wisentry-user"]).toBe("dev-user");
    expect(init.headers.authorization).toBe(`Bearer ${config.token}`);
  });
  it("passes a valid since cursor and refuses a bad one with 400", async () => {
    const f = up(list);
    const since = "2026-11-01T00:00:00.000Z";
    expect((await handleStudio(req(`runs?since=${encodeURIComponent(since)}`), ["runs"], d(f))).status).toBe(200);
    expect(calls(f)[0]![0]).toBe(`http://agents/studio/runs?since=${encodeURIComponent(since)}`);
    const g = up(list);
    for (const bad of ["yesterday", "2026-11-01", "1700000000"]) expect((await handleStudio(req(`runs?since=${bad}`), ["runs"], d(g))).status).toBe(400);
    expect(g).not.toHaveBeenCalled();
  });
  it("forwards GET /studio/runs/:runId and returns the run with its steps", async () => {
    const f = up(detail);
    const r = await handleStudio(req(`runs/${RUN}`), ["runs", RUN], d(f));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ run: toRunRow(detail.run as never, detail.steps as never) });
    expect(calls(f)[0]![0]).toBe(`http://agents/studio/runs/${RUN}`);
  });
  it("refuses a bad run id with 400 and never calls upstream", async () => {
    const f = up(detail);
    for (const bad of ["..", "a b", "-x", "x".repeat(201), "a/b"]) expect((await handleStudio(req("runs/x"), ["runs", bad], d(f))).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
  it("answers 404 for an unknown run and for a deeper path", async () => {
    expect((await handleStudio(req(`runs/${RUN}`), ["runs", RUN], d(up({ error: "Not found" }, 404)))).status).toBe(404);
    const f = up(detail);
    expect((await handleStudio(req(`runs/${RUN}/steps`), ["runs", RUN, "steps"], d(f))).status).toBe(404);
    expect(f).not.toHaveBeenCalled();
  });
  it("is GET only and dev session only", async () => {
    const f = up(list);
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect((await handleStudio(req("runs", m), ["runs"], d(f))).status).toBe(404);
      expect((await handleStudio(req(`runs/${RUN}`, m), ["runs", RUN], d(f))).status).toBe(404);
    }
    expect((await handleStudio(req(), ["runs"], d(f, { env: { DEPLOY_ENV: "production" } }))).status).toBe(404);
    expect((await handleStudio(req(), ["runs"], d(f, { env: {} }))).status).toBe(404);
    expect(f).not.toHaveBeenCalled();
  });
  it("answers 503 without config and 429 at the limit", async () => {
    const f = up(list);
    expect((await handleStudio(req(), ["runs"], d(f, { config: null }))).status).toBe(503);
    expect((await handleStudio(req(), ["runs"], d(f, { limiter: { hit: () => false } }))).status).toBe(429);
    expect((await handleStudio(req(`runs/${RUN}`), ["runs", RUN], d(f, { limiter: { hit: () => false } }))).status).toBe(429);
    expect(f).not.toHaveBeenCalled();
  });
  it("answers 503 on any upstream failure or a body that fails the H4 schema", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const bad = [
      up({ ...list, rows: [{ ...summary, email: "founder@example.com" }] }),
      up({ ...list, spendUsd: -1 }),
      up({ ...list, rows: [{ ...summary, status: "maybe" }] }),
      up({ error: "Unavailable" }, 503),
      up({ error: "Not found" }, 404),
      up({ error: "Bad request" }, 400),
      up({ error: "boom" }, 500),
      vi.fn(async () => new Response("not json", { status: 200 })),
      vi.fn(async () => { throw new Error("LINKUP_API_KEY /home/x/key.json founder@example.com"); }),
    ];
    const bodies: string[] = [];
    for (const f of bad) {
      const r = await handleStudio(req(), ["runs"], d(f));
      expect(r.status).toBe(503);
      bodies.push(await r.text());
    }
    const r = await handleStudio(req(`runs/${RUN}`), ["runs", RUN], d(up({ ...detail, steps: [{ ...step("x"), errorCode: "has spaces in it" }] })));
    expect(r.status).toBe(503);
    bodies.push(await r.text());
    const all = bodies.join("\n") + JSON.stringify(spy.mock.calls);
    for (const s of ["founder", "example.com", "LINKUP_API_KEY", "/home", config.token, "http://agents", "has spaces"]) expect(all).not.toContain(s);
    spy.mockRestore();
  });
});
