// H11 (ADR #158 D5 step 1): app.decision_log on a real Postgres. Needs DATABASE_URL and the migrated schema (npm run db:migrate, through 0039);
// without it, it is skipped.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { pgDecisionLogStore } from "../src/decisions/store-pg";
import { pgInboxStore } from "../src/inbox/store";
import { deleteProjectData } from "../src/privacy/delete";

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const rid = () => Math.random().toString(36).slice(2, 10);
const made: string[] = [];
const fresh = () => { const p = `pgtest-declog-${rid()}`; made.push(p); return p; };
const rpt = () => `rpt_${(rid() + rid() + rid()).slice(0, 20).padEnd(20, "0")}`;
const T = (m: number) => new Date(Date.UTC(2026, 10, 18, 9, m));
/** The view's columns and the only text columns it may carry: ids and enums. */
const COLUMNS = ["project_id", "source", "source_id", "at", "gate", "status", "report_id", "section_id", "value", "reason", "version", "created_by"];
const TEXT_COLUMNS = COLUMNS.filter((c) => !["at", "version"].includes(c));

async function seed(p: string) {
  const inbox = pgInboxStore(pool!);
  const decided = await inbox.open({ projectId: p, runKind: "report", runId: "r-decided", gate: "quote", detail: { quoteUsd: 0.75 }, resume: { kind: "none", actions: ["approve", "decline"] }, now: T(0) });
  await inbox.decide(p, decided.id, "approved", "founder@example.com", T(10));
  const open = await inbox.open({ projectId: p, runKind: "report", runId: "r-open", gate: "quote", detail: { quoteUsd: 0.5 }, resume: { kind: "none", actions: ["approve"] }, now: T(1) });
  const reportId = rpt();
  await pool!.query("INSERT INTO app.reports (id, project_id, status, started_at, finished_at) VALUES ($1,$2,'done',$3,$3)", [reportId, p, T(2)]);
  await pool!.query("INSERT INTO app.report_feedback (report_id, project_id, section_id, value, reason, created_at) VALUES ($1,$2,'audience','down','unclear',$3)", [reportId, p, T(5)]);
  await pool!.query("INSERT INTO app.briefs (project_id, version, content, created_by, created_at) VALUES ($1,1,$2,'site',$3)", [p, JSON.stringify({ product: "free text idea" }), T(3)]);
  return { decided: decided.id, open: open.id, reportId };
}

describe.skipIf(!pool)("app.decision_log in Postgres (needs DATABASE_URL and the migrated schema)", () => {
  it("has exactly the D5 step 1 columns, no json, and text only for ids and enums", async () => {
    const r = await pool!.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'app' AND table_name = 'decision_log' ORDER BY ordinal_position");
    expect(r.rows.map((x) => x.column_name)).toEqual(COLUMNS);
    expect(r.rows.filter((x) => /json/.test(x.data_type))).toEqual([]);
    expect(r.rows.filter((x) => /text|char/.test(x.data_type)).map((x) => x.column_name)).toEqual(TEXT_COLUMNS);
    expect(Object.fromEntries(r.rows.map((x) => [x.column_name, x.data_type]))).toMatchObject({ at: "timestamp with time zone", version: "integer" });
  });

  it("is a view, not a table", async () => {
    const r = await pool!.query("SELECT table_type FROM information_schema.tables WHERE table_schema = 'app' AND table_name = 'decision_log'");
    expect(r.rows).toEqual([{ table_type: "VIEW" }]);
  });

  it("shows a decided inbox item, feedback and a Brief version newest first, and never the open item", async () => {
    const p = fresh();
    const s = await seed(p);
    const out = await pgDecisionLogStore(pool!).list(p);
    expect(out.map((d) => d.source)).toEqual(["inbox", "report_feedback", "brief"]);
    expect(out[0]).toEqual({ source: "inbox", projectId: p, id: s.decided, at: T(10), gate: "quote", status: "approved" });
    expect(out[1]).toMatchObject({ source: "report_feedback", reportId: s.reportId, sectionId: "audience", value: "down", reason: "unclear", at: T(5) });
    expect(out[2]).toMatchObject({ source: "brief", version: 1, createdBy: "site", at: T(3) });
    expect(out.some((d) => d.id === s.open)).toBe(false);
    expect(JSON.stringify(out)).not.toMatch(/founder@example\.com|free text idea|quoteUsd/);
  });

  it("an item put back to open leaves the log, and an expired one is in it", async () => {
    const p = fresh();
    const s = await seed(p);
    await pgInboxStore(pool!).reopen(p, s.decided);
    expect((await pgDecisionLogStore(pool!).list(p)).some((d) => d.id === s.decided)).toBe(false);
    // The same change expireDue makes, scoped to this project so the test never closes another database row.
    await pool!.query("UPDATE app.inbox_items SET status = 'expired', decided_at = $2 WHERE project_id = $1 AND status = 'open'", [p, T(30)]);
    const inbox = (await pgDecisionLogStore(pool!).list(p)).filter((d) => d.source === "inbox");
    expect(inbox.map((d) => d.source === "inbox" && d.status)).toEqual(["expired", "expired"]);
  });

  it("never returns another project's rows", async () => {
    const a = fresh(), b = fresh();
    await seed(a); const sb = await seed(b);
    const out = await pgDecisionLogStore(pool!).list(a);
    expect(out).toHaveLength(3);
    expect(out.every((d) => d.projectId === a)).toBe(true);
    expect(JSON.stringify(out)).not.toContain(b);
    expect(JSON.stringify(out)).not.toContain(sb.reportId);
  });

  it("empties for a deleted project through its base tables, and keeps another project's rows", async () => {
    const a = fresh(), b = fresh();
    await seed(a); await seed(b);
    await deleteProjectData(pool!, a);
    expect(await pgDecisionLogStore(pool!).list(a)).toEqual([]);
    expect(await pgDecisionLogStore(pool!).list(b)).toHaveLength(3);
  });

  afterAll(async () => {
    for (const p of made) await deleteProjectData(pool!, p);
    await pool!.end();
  });
});
