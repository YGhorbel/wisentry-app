import { describe, expect, it, vi } from "vitest";
import { RunNowAnswerSchema, RunNowQuoteSchema } from "@/lib/studio/run-now";
import { handleVisibilityRun } from "@/server/agents/visibility-run";

const config = { baseUrl: "http://agents", token: "t".repeat(32), timeoutMs: 1000 };
const dev = { DEPLOY_ENV: "development" };
const noLimit = { hit: () => true } as never;
const fp = "a".repeat(64);
const quote = { usd: 0, jobs: 3, targets: ["stub"], maxUsdRun: 1, runType: "dev", skipped: {}, fingerprint: fp };
const confirmQ = `?confirm=1&quote=${fp}`;
const req = (query = "", method = "POST", headers: Record<string, string> = {}) => new Request(`http://localhost/api/visibility/run${query}`, { method, headers: { origin: "http://localhost", ...headers } });
const d = (f: unknown, extra: object = {}) => ({ env: dev, config, fetchFn: f as typeof fetch, limiter: noLimit, ...extra });
const calls = (f: ReturnType<typeof vi.fn>) => f.mock.calls as unknown as Array<[string, { method: string; headers: Record<string, string> }]>;
/** Upstream fake: the quote call (no confirm) answers `q`, the confirm call answers `c`. */
const upstream = (q: { body: unknown; status?: number }, c: { body: unknown; status?: number } = { body: { started: true, quote }, status: 202 }) =>
  vi.fn(async (url: string) => {
    const a = url.includes("?confirm=1") ? c : q;
    return Response.json(a.body, { status: a.status ?? 200 });
  });
const quoteOk = () => upstream({ body: { started: false, quote } });

describe("Run now schemas (A7)", () => {
  it("accept the agents route's quote and refuse a stray field", () => {
    expect(RunNowQuoteSchema.safeParse(quote).success).toBe(true);
    expect(RunNowQuoteSchema.safeParse({ ...quote, prompt: "best serum" }).success).toBe(false);
    expect(RunNowQuoteSchema.safeParse({ ...quote, usd: -1 }).success).toBe(false);
    expect(RunNowQuoteSchema.safeParse({ ...quote, fingerprint: "abc" }).success).toBe(false);
    expect(RunNowAnswerSchema.safeParse({ started: false, quote }).success).toBe(true);
  });
});

describe("visibility run gateway (A7)", () => {
  it("answers 404 in production, even with a session, and calls nothing", async () => {
    const f = quoteOk();
    const identity = async () => ({ userId: "u", projectId: "p" });
    for (const env of [{ DEPLOY_ENV: "production" }, { DEPLOY_ENV: "staging" }, {}]) {
      const r = await handleVisibilityRun(req(), d(f, { env, identity }));
      expect(r.status).toBe(404);
    }
    expect(f).not.toHaveBeenCalled();
  });

  it("answers 401 without a session and calls nothing", async () => {
    const f = quoteOk();
    const r = await handleVisibilityRun(req(), d(f, { identity: async () => null }));
    expect(r.status).toBe(401);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(f).not.toHaveBeenCalled();
  });

  it("answers 401 for a magic-link setup without a cookie (real session check)", async () => {
    const f = quoteOk();
    const env = { ...dev, AUTH_SESSION_SECRET: "s".repeat(40), AUTH_SITE_URL: "http://localhost:3000" };
    const r = await handleVisibilityRun(req("", "POST", { origin: "http://localhost:3000" }), d(f, { env }));
    expect(r.status).toBe(401);
    expect(f).not.toHaveBeenCalled();
  });

  it("only takes POST with no query or confirm=1 bound to a quote fingerprint", async () => {
    const f = quoteOk();
    expect((await handleVisibilityRun(req("", "GET"), d(f))).status).toBe(404);
    expect((await handleVisibilityRun(req("?confirm=yes"), d(f))).status).toBe(400);
    expect((await handleVisibilityRun(req("?confirm=1&x=2"), d(f))).status).toBe(400);
    expect((await handleVisibilityRun(req("?confirm=1"), d(f))).status).toBe(400);
    expect((await handleVisibilityRun(req("?confirm=1&quote=abc"), d(f))).status).toBe(400);
    expect((await handleVisibilityRun(req(`${confirmQ}&x=2`), d(f))).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });

  it("answers 503 when the agents server is not configured", async () => {
    expect((await handleVisibilityRun(req(), d(quoteOk(), { config: null }))).status).toBe(503);
  });

  it("returns the quote without starting a run, with the gateway's identity", async () => {
    const f = quoteOk();
    const r = await handleVisibilityRun(req("", "POST", { "x-wisentry-user": "evil", "x-wisentry-project": "evil" }), d(f));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ started: false, quote });
    expect(calls(f)).toHaveLength(1);
    const [url, init] = calls(f)[0]!;
    expect(url).toBe("http://agents/visibility/run");
    expect(init.method).toBe("POST");
    expect(init.headers["x-wisentry-user"]).toBe("dev-user");
    expect(init.headers["x-wisentry-project"]).toBe("dev-project");
    expect(init.headers.authorization).toBe(`Bearer ${config.token}`);
  });

  it("starts a confirmed run: 202, after a fresh quote check", async () => {
    const f = quoteOk();
    const r = await handleVisibilityRun(req(confirmQ), d(f));
    expect(r.status).toBe(202);
    expect(await r.json()).toEqual({ started: true, quote });
    expect(calls(f).map(([u]) => u)).toEqual(["http://agents/visibility/run", `http://agents/visibility/run${confirmQ}`]);
  });

  it("refuses a confirm with 409 quote_changed, and never confirms, when the fresh quote is not the one shown", async () => {
    const f = upstream({ body: { started: false, quote: { ...quote, jobs: 4, fingerprint: "b".repeat(64) } } });
    const r = await handleVisibilityRun(req(confirmQ), d(f));
    expect(r.status).toBe(409);
    expect((await r.json()).error).toBe("quote_changed");
    expect(calls(f).some(([u]) => u.includes("?confirm=1"))).toBe(false);
  });

  it("passes the agents route's own 409 quote_changed on confirm", async () => {
    const f = upstream({ body: { started: false, quote } }, { body: { error: "quote_changed", quote }, status: 409 });
    const r = await handleVisibilityRun(req(confirmQ), d(f));
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "quote_changed", quote });
  });

  it("passes the monthly cap refusal as 409 with the quote", async () => {
    const f = upstream({ body: { error: "monthly_cap", quote }, status: 409 });
    for (const q of ["", confirmQ]) {
      const r = await handleVisibilityRun(req(q), d(f));
      expect(r.status).toBe(409);
      expect(await r.json()).toEqual({ error: "monthly_cap", quote });
    }
    expect(calls(f).some(([u]) => u.includes("?confirm=1"))).toBe(false);
  });

  it("refuses a run that would not use the dev stub engines (409 not_dev), and never confirms it", async () => {
    const paid = { ...quote, usd: 0.4, targets: ["openai"], runType: "internal_test" };
    const f = upstream({ body: { started: false, quote: paid } });
    for (const q of ["", confirmQ]) {
      const r = await handleVisibilityRun(req(q), d(f));
      expect(r.status).toBe(409);
      expect((await r.json()).error).toBe("not_dev");
    }
    expect(calls(f).some(([u]) => u.includes("?confirm=1"))).toBe(false);
  });

  it("turns an unknown refusal, a stray field, an error or a throw into 502", async () => {
    const cases = [
      upstream({ body: { error: "something_new", quote }, status: 409 }),
      upstream({ body: { started: false, quote: { ...quote, prompt: "best serum" } } }),
      upstream({ body: { error: "boom" }, status: 500 }),
      vi.fn(async () => { throw new Error("down"); }),
    ];
    for (const f of cases) expect((await handleVisibilityRun(req(), d(f))).status).toBe(502);
  });

  it("passes the agents route's 429 and limits callers itself", async () => {
    expect((await handleVisibilityRun(req(), d(upstream({ body: { error: "Too many requests" }, status: 429 })))).status).toBe(429);
    const r = await handleVisibilityRun(req(), d(quoteOk(), { limiter: { hit: () => false } }));
    expect(r.status).toBe(429);
  });
});
