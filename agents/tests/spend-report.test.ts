import { describe, expect, it } from "vitest";
import { createBudget, DEFAULT_BUDGET } from "../src/listener/budget";
import { runReport } from "../src/report/run";
import { createReportRoutes } from "../src/report/routes";
import type { SectionWriter } from "../src/report/writer";
import { openProjectBudget } from "../src/spend/project-budget";
import { memorySpendStore } from "../src/spend/store";
import { NOW, quietFakes, reportWorld } from "./helpers/report-fakes";

const MISTRAL = "bedrock/mistral.mistral-large-3-675b-instruct";
/** A writer that behaves like the real one toward the budget: quote first, spend what it used, refuse when the quote is refused. */
const meteredWriter = (draftFor: (ids: string[]) => string[]): SectionWriter => async ({ prompt, budget }) => {
  const est = { inputTokens: 10_000, outputTokens: 2_000 };
  if (!budget.quote("model", est)) return { kind: "budget", usage: { inputTokens: 0, outputTokens: 0 } };
  budget.spend("model", est);
  const ids = [...prompt.matchAll(/<claim id="(clm_[a-z0-9]{20})"/g)].map((m) => m[1]!);
  return { kind: "ok", usage: est, drafts: draftFor(ids).map((id) => ({ text: "Freelancers ask for a tool that splits invoices across 3 clients.", claimIds: [id] })) };
};

describe("a report stopped by the monthly limit", () => {
  it("ends with the sections it could write, names the rest as monthly_cap gaps, and records the spend", async () => {
    const w = await reportWorld();
    const store = memorySpendStore();
    const spend = { store, clock: () => NOW, caps: { projectUsd: 5, totalUsd: 50 }, defaultModelId: MISTRAL };
    const pb = await openProjectBudget(spend, { projectId: "p1", runKind: "report", runId: "r-1", holdUsd: 0.01 }); // room for one $0.008 call
    if (!pb.ok) throw new Error("refused");
    const r = await runReport(
      { reports: w.reports, insights: w.insights, ledger: w.ledger, briefs: w.briefs, writer: meteredWriter((ids) => ids.slice(0, 1)), ...quietFakes(), clock: () => NOW },
      { projectId: "p1", insightRunIds: [w.run], budget: createBudget(DEFAULT_BUDGET, undefined, pb.budget), stoppedBy: () => (pb.capped() ? "monthly_cap" : undefined) },
    );
    await pb.close();
    expect(r.status).toBe("done");
    expect(r.sections.some((s) => s.status === "ready")).toBe(true);
    expect(r.sections.some((s) => s.status === "failed")).toBe(true);
    expect(r.gaps.map((g) => g.reason)).toContain("monthly_cap");
    expect(r.gaps.map((g) => g.reason)).not.toContain("budget");
    expect(await store.monthSpend("p1", "2026-11")).toBeLessThanOrEqual(0.01 + 1e-9);
  });
});

describe("POST /reports with no room left", () => {
  it("answers 409 with a plain message, creates no report and starts nothing", async () => {
    const w = await reportWorld();
    const token = "t".repeat(32);
    const started: unknown[] = [];
    const routes = createReportRoutes({
      reports: w.reports, ledger: w.ledger, briefs: w.briefs, internalToken: token, now: () => NOW, start: (a) => { started.push(a); },
      admit: async () => ({ ok: false, reason: "monthly_cap", message: "This project reached its $0.00 monthly limit. Nothing more runs until 1 December unless the limit is raised." }),
    }) as unknown as Array<{ path: string; method: string; handler: (c: unknown) => Promise<Response> }>;
    const h = new Headers({ authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "p1" });
    const raw = new Request("http://agents/x", { method: "POST", headers: h, body: JSON.stringify({ insightRunIds: [w.run] }) });
    const c = { req: { header: (n: string) => h.get(n) ?? undefined, raw, param: () => undefined }, json: (b: unknown, status = 200) => Response.json(b, { status }) };
    const res = await routes.find((r) => r.method === "POST" && r.path === "/reports")!.handler(c);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "monthly_cap", message: expect.stringContaining("monthly limit") });
    expect(started).toEqual([]);
  });
});
