import { describe, expect, it, vi } from "vitest";
import { createRateLimiter } from "@/server/agents/rate-limit";
import { handleReport } from "@/server/agents/report";
import { SAMPLE_REPORT } from "@/lib/dashboard/report";

const config = { baseUrl: "http://agents.test", token: "tok-" + "x".repeat(28), timeoutMs: 1000 };
const dev = { DEPLOY_ENV: "development" };
const ID = "rpt_" + "a".repeat(20), RUN = "irun_" + "b".repeat(20);
const req = (method: string, body?: unknown, headers: Record<string, string> = {}) => new Request("http://localhost/api/report", { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { origin: "http://localhost", ...headers } });
const ok = (data: unknown = { ok: true }, status = 200) => vi.fn(async () => new Response(JSON.stringify(data), { status }));

describe("report gateway", () => {
  it("is not available outside development", async () => {
    expect((await handleReport(req("GET"), [ID], { env: { DEPLOY_ENV: "production" }, config })).status).toBe(404);
  });
  it("forwards a start with gateway-made identity and drops browser identity headers", async () => {
    const fetchFn = ok({ started: true, reportId: ID }, 202);
    const res = await handleReport(req("POST", { insightRunIds: [RUN] }, { "x-wisentry-project": "evil", authorization: "Bearer evil" }), [], { env: dev, config, fetchFn });
    expect(res.status).toBe(202);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://agents.test/reports");
    expect(init.headers).toMatchObject({ "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project", authorization: `Bearer ${config.token}` });
  });
  it("rejects a body that names a project, a bad id and unknown paths before any call", async () => {
    const fetchFn = ok();
    for (const [method, body, segs] of [["POST", { insightRunIds: [RUN], projectId: "x" }, []], ["POST", { insightRunIds: ["no"] }, []], ["GET", undefined, ["bad"]], ["GET", undefined, [ID, "nope"]], ["POST", { sectionId: "audience", value: "meh" }, [ID, "feedback"]], ["GET", undefined, [ID, "evidence", "x"]]] as const) {
      expect((await handleReport(req(method, body), [...segs], { env: dev, config, fetchFn })).status).toBeGreaterThanOrEqual(400);
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("passes reads and feedback through to fixed upstream paths only", async () => {
    const fetchFn = ok();
    await handleReport(req("GET"), [ID, "evidence"], { env: dev, config, fetchFn });
    await handleReport(req("POST", { sectionId: "audience", value: "up" }), [ID, "feedback"], { env: dev, config, fetchFn });
    expect(fetchFn.mock.calls.map((c) => (c as unknown as [string])[0])).toEqual([`http://agents.test/reports/${ID}/evidence`, `http://agents.test/reports/${ID}/feedback`]);
  });
  it("passes a section with experiments through unchanged, and the sample experiment is labelled SAMPLE", async () => {
    const sec = SAMPLE_REPORT.sections.find((x) => x.sectionId === "experiments")!;
    expect(sec.experiments).toHaveLength(1);
    expect(sec.experiments![0].hypothesis.change).toContain("[SAMPLE]");
    expect(sec.experiments![0].decisionRule.source).toBe("default");
    const res = await handleReport(req("GET"), [ID], { env: dev, config, fetchFn: ok({ sections: [sec] }) });
    expect((await res.json()).sections[0]).toEqual(sec);
  });
  it("streams server-sent events through unchanged", async () => {
    const fetchFn = vi.fn(async () => new Response("event: section\ndata: {}\n\n", { status: 200 }));
    const res = await handleReport(req("GET"), [ID, "events"], { env: dev, config, fetchFn });
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    expect(await res.text()).toContain("event: section");
  });
  it("rate-limits and maps upstream failures without leaking their body", async () => {
    const lim = createRateLimiter({ max: 1, windowMs: 60_000 });
    const fetchFn = vi.fn(async () => new Response("secret upstream text", { status: 500 }));
    const d = { env: dev, config, fetchFn, readLimiter: lim };
    const first = await handleReport(req("GET"), [ID], d);
    expect(first.status).toBe(502); expect(await first.text()).not.toContain("secret");
    expect((await handleReport(req("GET"), [ID], d)).status).toBe(429);
  });
});
