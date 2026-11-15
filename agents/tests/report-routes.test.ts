import { beforeEach, describe, expect, it } from "vitest";
import { createReportRoutes } from "../src/report/routes";
import { runReport } from "../src/report/run";
import { buildDossier } from "../src/report/explorer";
import { budget, NOW, quietFakes, reportWorld, scriptedWriter } from "./helpers/report-fakes";

const token = "t".repeat(32);
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "p1" };
const other = { ...good, "x-wisentry-project": "p2" };
function ctx(method: string, body: unknown, headers: Record<string, string>, params: Record<string, string> = {}) {
  const h = new Headers(headers);
  const raw = new Request("http://agents/x", { method, headers: h, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  return { req: { header: (n: string) => h.get(n) ?? undefined, raw, param: (n: string) => params[n] }, json: (b: unknown, status = 200) => Response.json(b, { status }) };
}

let w: Awaited<ReturnType<typeof reportWorld>>;
let routes: Route[];
let started: Array<{ projectId: string; reportId: string; insightRunIds: string[] }>;
const find = (method: string, path: string) => routes.find((r) => r.method === method && r.path === path)!;
const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = good, params: Record<string, string> = {}) => {
  const res = await find(method, path).handler(ctx(method, body, headers, params));
  return { status: res.status, body: (await res.json().catch(() => null)) as any, res };
};
const writer = () => scriptedWriter((_ids, prompt) => /Section: audience/.test(prompt) ? [{ text: "Freelancers ask for a tool that splits invoices across 3 clients.", claimIds: [w.claims.seg1.id] }] : []);

beforeEach(async () => {
  w = await reportWorld();
  started = [];
  routes = createReportRoutes({ reports: w.reports, ledger: w.ledger, briefs: w.briefs, internalToken: token, now: () => NOW, pollMs: 5, start: (a) => { started.push(a); } }) as unknown as Route[];
});

describe("report routes", () => {
  it("refuses callers without the token or identity", async () => {
    for (const h of [{}, { ...good, authorization: "Bearer nope" }, { ...good, "x-wisentry-project": "../x" }]) {
      expect((await call("GET", "/reports/:id", undefined, h as Record<string, string>, { id: "rpt_" + "a".repeat(20) })).status).toBe(403);
      expect((await call("POST", "/reports", { insightRunIds: [w.run] }, h as Record<string, string>)).status).toBe(403);
    }
  });
  it("start validates the body, creates the row, returns at once and hands the run on", async () => {
    expect((await call("POST", "/reports", { insightRunIds: ["nope"] })).status).toBe(400);
    expect((await call("POST", "/reports", { insightRunIds: [w.run], projectId: "p2" })).status).toBe(400); // a body never names a project
    const r = await call("POST", "/reports", { insightRunIds: [w.run] });
    expect(r.status).toBe(202);
    expect(started).toEqual([{ projectId: "p1", reportId: r.body.reportId, insightRunIds: [w.run] }]);
    expect((await w.reports.getReport("p1", r.body.reportId))?.status).toBe("running");
  });
  it("limits starts per project", async () => {
    for (let i = 0; i < 3; i++) expect((await call("POST", "/reports", { insightRunIds: [w.run] })).status).toBe(202);
    expect((await call("POST", "/reports", { insightRunIds: [w.run] })).status).toBe(429);
    expect((await call("POST", "/reports", { insightRunIds: [w.run] }, other)).status).toBe(202);
  });
  it("another project's report is a 404 on every read and on feedback", async () => {
    const id = await w.reports.startReport({ projectId: "p1", insightRunIds: [], now: NOW });
    for (const p of ["/reports/:id", "/reports/:id/evidence", "/reports/:id/competitors", "/reports/:id/events"]) expect((await call("GET", p, undefined, other, { id })).status).toBe(404);
    expect((await call("POST", "/reports/:id/feedback", { sectionId: "audience", value: "up" }, other, { id })).status).toBe(404);
    expect((await call("GET", "/reports/:id", undefined, good, { id: "bad" })).status).toBe(404);
  });
  it("returns the report with its sections, and the explorer joins stored claims and quotes", async () => {
    const reportId = await w.reports.startReport({ projectId: "p1", insightRunIds: [w.run], now: NOW });
    await runReport({ reports: w.reports, insights: w.insights, ledger: w.ledger, briefs: w.briefs, writer: writer(), ...quietFakes(), clock: () => NOW }, { projectId: "p1", insightRunIds: [w.run], budget: budget(), reportId });
    const got = await call("GET", "/reports/:id", undefined, good, { id: reportId });
    expect(got.body.status).toBe("done");
    expect(got.body.sections.map((s: any) => s.sectionId)).toEqual(expect.arrayContaining(["audience", "geography", "experiments", "evidence"]));
    const ex = await call("GET", "/reports/:id/evidence", undefined, good, { id: reportId });
    expect(ex.body.claims).toHaveLength(1);
    expect(ex.body.claims[0]).toMatchObject({ claimId: w.claims.seg1.id, status: "verified", sentences: [{ sectionId: expect.any(String) }] });
    expect(ex.body.claims[0].evidence[0]).toMatchObject({ quote: "splits invoices between my 3 clients", url: "https://example.com/t/1" });
  });
  it("the explorer lists the claims an experiment cites, like a sentence's", async () => {
    const reportId = await w.reports.startReport({ projectId: "p1", insightRunIds: [w.run], now: NOW });
    const experimentWriter = async () => ({ kind: "ok" as const, usage: { inputTokens: 1, outputTokens: 1 }, drafts: [{
      change: "Show a split-invoice example on the landing page", basis: { text: "Freelancers ask for a tool that splits invoices across 3 clients.", claimIds: [w.claims.seg1.id] },
      audienceClaimId: w.claims.seg1.id, channel: "landing_page", metric: "signup_rate" }] });
    await runReport({ reports: w.reports, insights: w.insights, ledger: w.ledger, briefs: w.briefs, writer: writer(), experimentWriter, ...quietFakes(), clock: () => NOW }, { projectId: "p1", insightRunIds: [w.run], budget: budget(), reportId });
    const got = await call("GET", "/reports/:id", undefined, good, { id: reportId });
    const sec = got.body.sections.find((s: any) => s.sectionId === "experiments");
    expect(sec.experiments).toHaveLength(1);
    expect(sec.experiments[0].decisionRule.source).toBe("default");
    const ex = await call("GET", "/reports/:id/evidence", undefined, good, { id: reportId });
    const cited = ex.body.claims.find((c: any) => c.claimId === w.claims.seg1.id);
    expect(cited.sentences.map((x: any) => x.sectionId)).toEqual(expect.arrayContaining(["audience", "experiments"]));
  });
  it("the stream sends each saved section once, then done", async () => {
    const reportId = await w.reports.startReport({ projectId: "p1", insightRunIds: [w.run], now: NOW });
    await runReport({ reports: w.reports, insights: w.insights, ledger: w.ledger, briefs: w.briefs, writer: writer(), ...quietFakes(), clock: () => NOW }, { projectId: "p1", insightRunIds: [w.run], budget: budget(), reportId });
    const res = await find("GET", "/reports/:id/events").handler(ctx("GET", undefined, good, { id: reportId }));
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    const text = await res.text();
    const names = [...text.matchAll(/^event: (\w+)$/gm)].map((m) => m[1]);
    expect(names.filter((n) => n === "section").length).toBe(6);
    expect(names.at(-1)).toBe("done");
  });
  it("feedback accepts only the enums and a known section", async () => {
    const id = await w.reports.startReport({ projectId: "p1", insightRunIds: [], now: NOW });
    expect((await call("POST", "/reports/:id/feedback", { sectionId: "audience", value: "down", reason: "unclear" }, good, { id })).status).toBe(201);
    expect((await call("POST", "/reports/:id/feedback", { sectionId: "audience", value: "meh" }, good, { id })).status).toBe(400);
    expect((await call("POST", "/reports/:id/feedback", { sectionId: "nope", value: "up" }, good, { id })).status).toBe(400);
    expect((await call("POST", "/reports/:id/feedback", { sectionId: "audience", value: "up", reason: "free text here" }, good, { id })).status).toBe(400);
    expect(await w.reports.listFeedback("p1", id)).toHaveLength(1);
  });
});

describe("dossier", () => {
  it("lists a Brief competitor's claims by name, with counts made by code", () => {
    const brief = { competitors: { status: "observed", value: ["Halo", "Fieldnote"], quote: "q" } } as never;
    const claims = [{ claimId: "c1", text: "Reviewers complain that Halo stings.", claimType: "objection", strength: "weak", kind: "observed", status: "verified", caveats: [], sentences: [], evidence: [{ id: "e1" }, { id: "e2" }], sourceCount: 2 }] as never;
    const d = buildDossier(brief, claims);
    expect(d.map((x) => x.competitor)).toEqual(["Halo", "Fieldnote"]);
    expect(d[0]).toMatchObject({ evidenceQuotes: 2, claims: [{ claimId: "c1", sourceCount: 2 }] });
    expect(d[1].claims).toEqual([]);
    expect(buildDossier(null, claims)).toEqual([]);
  });
});
