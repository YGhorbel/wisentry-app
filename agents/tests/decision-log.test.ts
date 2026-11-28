// H11 (ADR #158 D5 step 1): the decision log is the app.decision_log view over decided inbox items, report feedback and Brief versions.
// Memory fake and the Postgres store on a fake pool, plus SQL-text checks on migration 0039. No database runs here.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Decision, DEFAULT_LIMIT, MAX_LIMIT, type DecisionLogStore } from "../src/decisions/store";
import { memoryDecisionLogStore, type BriefRow, type FeedbackRow } from "../src/decisions/store-memory";
import { pgDecisionLogStore } from "../src/decisions/store-pg";
import type { InboxItem } from "../src/inbox/schema";

const T = (m: number) => new Date(Date.UTC(2026, 10, 18, 9, m));
const RPT = "rpt_abcdefghij0123456789";
const inbox = (o: Partial<InboxItem> & { id: string; projectId: string }): InboxItem => ({
  gate: "quote", detail: { quoteUsd: 0.75 }, resume: { kind: "none", actions: ["approve", "decline"] }, status: "open",
  runKind: "report", runId: "r1", createdAt: T(0), expiresAt: T(59), ...o,
});
const feedback = (o: Partial<FeedbackRow> & { id: number; projectId: string }): FeedbackRow => ({ reportId: RPT, sectionId: "audience", value: "down", reason: "unclear", createdAt: T(5), ...o });
const brief = (o: Partial<BriefRow> & { id: number; projectId: string }): BriefRow => ({ version: 1, createdBy: "site", createdAt: T(1), content: { product: "an idea in free text" }, ...o });

describe("memoryDecisionLogStore", () => {
  it("returns a decided inbox item and never an open one", async () => {
    const s = memoryDecisionLogStore({ inbox: [
      inbox({ id: "inb_decided0000000000000", projectId: "p1", status: "approved", decidedAt: T(10), decidedBy: "founder@example.com" }),
      inbox({ id: "inb_open00000000000000000", projectId: "p1" }),
    ] });
    expect(await s.list("p1")).toEqual([{ source: "inbox", projectId: "p1", id: "inb_decided0000000000000", at: T(10), gate: "quote", status: "approved" }]);
  });

  it("keeps expired and cancelled items, which are decided too", async () => {
    const s = memoryDecisionLogStore({ inbox: [
      inbox({ id: "inb_a", projectId: "p1", status: "expired", decidedAt: T(20) }),
      inbox({ id: "inb_b", projectId: "p1", status: "cancelled", decidedAt: T(21), gate: "day_cap" }),
    ] });
    expect((await s.list("p1")).map((d) => d.source === "inbox" && d.status)).toEqual(["cancelled", "expired"]);
  });

  it("never returns another project's rows", async () => {
    const s = memoryDecisionLogStore({
      inbox: [inbox({ id: "inb_x", projectId: "p2", status: "declined", decidedAt: T(10) })],
      feedback: [feedback({ id: 1, projectId: "p2" })],
      briefs: [brief({ id: 1, projectId: "p2" })],
    });
    expect(await s.list("p1")).toEqual([]);
    expect(await s.list("p2")).toHaveLength(3);
  });

  it("maps feedback and Brief versions to ids, enums and times, newest first", async () => {
    const s = memoryDecisionLogStore({
      inbox: [inbox({ id: "inb_c", projectId: "p1", status: "declined", decidedAt: T(3) })],
      feedback: [feedback({ id: 7, projectId: "p1", createdAt: T(5) }), feedback({ id: 8, projectId: "p1", value: "up", reason: null, createdAt: T(6) })],
      briefs: [brief({ id: 4, projectId: "p1", createdAt: T(1) }), brief({ id: 5, projectId: "p1", version: 2, createdBy: "user", createdAt: T(4) })],
    });
    expect(await s.list("p1")).toEqual([
      { source: "report_feedback", projectId: "p1", id: "8", at: T(6), reportId: RPT, sectionId: "audience", value: "up", reason: null },
      { source: "report_feedback", projectId: "p1", id: "7", at: T(5), reportId: RPT, sectionId: "audience", value: "down", reason: "unclear" },
      { source: "brief", projectId: "p1", id: "5", at: T(4), version: 2, createdBy: "user" },
      { source: "inbox", projectId: "p1", id: "inb_c", at: T(3), gate: "quote", status: "declined" },
      { source: "brief", projectId: "p1", id: "4", at: T(1), version: 1, createdBy: "site" },
    ]);
  });

  it("carries no detail, resume, content or decided_by into any row", async () => {
    const s = memoryDecisionLogStore({
      inbox: [inbox({ id: "inb_d", projectId: "p1", status: "approved", decidedAt: T(2), decidedBy: "founder@example.com" })],
      briefs: [brief({ id: 1, projectId: "p1" })],
    });
    const json = JSON.stringify(await s.list("p1"));
    expect(json).not.toMatch(/detail|resume|content|decidedBy|founder@example\.com|free text|quoteUsd/);
  });

  it("caps the list at the default 50 and accepts a smaller limit", async () => {
    const briefs = Array.from({ length: 60 }, (_, i) => brief({ id: i + 1, projectId: "p1", version: i + 1, createdAt: new Date(T(0).getTime() + i * 1000) }));
    const s = memoryDecisionLogStore({ briefs });
    const all = await s.list("p1");
    expect(DEFAULT_LIMIT).toBe(50);
    expect(all).toHaveLength(50);
    expect(all[0]).toMatchObject({ version: 60 });
    expect(await s.list("p1", { limit: 3 })).toHaveLength(3);
  });

  it("refuses an empty project id and a limit outside 1 to the max", async () => {
    const s = memoryDecisionLogStore({});
    await expect(s.list("")).rejects.toThrow();
    await expect(s.list("p1", { limit: 0 })).rejects.toThrow();
    await expect(s.list("p1", { limit: MAX_LIMIT + 1 })).rejects.toThrow();
  });

  it("every row it returns passes the strict Decision schema", async () => {
    const s: DecisionLogStore = memoryDecisionLogStore({
      inbox: [inbox({ id: "inb_e", projectId: "p1", status: "approved", decidedAt: T(2) })],
      feedback: [feedback({ id: 1, projectId: "p1" })],
      briefs: [brief({ id: 1, projectId: "p1" })],
    });
    for (const d of await s.list("p1")) expect(Decision.parse(d)).toEqual(d);
    expect(() => Decision.parse({ source: "inbox", projectId: "p1", id: "inb_e", at: T(2), gate: "quote", status: "approved", detail: {} })).toThrow();
    expect(() => Decision.parse({ source: "inbox", projectId: "p1", id: "inb_e", at: T(2), gate: "quote", status: "open" })).toThrow();
  });
});

function fakePool(rows: unknown[] = []) {
  const calls: { text: string; params: unknown[] }[] = [];
  return { calls, pool: { query: async (text: string, params: unknown[] = []) => { calls.push({ text, params }); return { rows, rowCount: rows.length }; } } };
}

describe("pgDecisionLogStore", () => {
  it("reads only the view, scoped by project with parameters, newest first, with the limit", async () => {
    const f = fakePool();
    await pgDecisionLogStore(f.pool).list("p1", { limit: 10 });
    const [c] = f.calls;
    expect(c!.text).toMatch(/FROM app\.decision_log WHERE project_id = \$1 ORDER BY at DESC, source COLLATE "C", source_id COLLATE "C" DESC LIMIT \$2/);
    expect(c!.text).not.toMatch(/inbox_items|report_feedback|briefs|detail|resume|content|decided_by|SELECT \*/);
    expect(c!.params).toEqual(["p1", 10]);
  });

  it("uses the default limit and maps each kind of row", async () => {
    const f = fakePool([
      { project_id: "p1", source: "inbox", source_id: "inb_f", at: T(9), gate: "alert", status: "approved", report_id: null, section_id: null, value: null, reason: null, version: null, created_by: null },
      { project_id: "p1", source: "report_feedback", source_id: "12", at: T(8), gate: null, status: null, report_id: RPT, section_id: "executive", value: "up", reason: null, version: null, created_by: null },
      { project_id: "p1", source: "brief", source_id: "3", at: T(7), gate: null, status: null, report_id: null, section_id: null, value: null, reason: null, version: 2, created_by: "guide" },
    ]);
    expect(await pgDecisionLogStore(f.pool).list("p1")).toEqual([
      { source: "inbox", projectId: "p1", id: "inb_f", at: T(9), gate: "alert", status: "approved" },
      { source: "report_feedback", projectId: "p1", id: "12", at: T(8), reportId: RPT, sectionId: "executive", value: "up", reason: null },
      { source: "brief", projectId: "p1", id: "3", at: T(7), version: 2, createdBy: "guide" },
    ]);
    expect(f.calls[0]!.params).toEqual(["p1", DEFAULT_LIMIT]);
  });

  it("throws on a row that breaks the contract instead of passing it on", async () => {
    const f = fakePool([{ project_id: "p1", source: "inbox", source_id: "inb_g", at: T(1), gate: "quote", status: "open" }]);
    await expect(pgDecisionLogStore(f.pool).list("p1")).rejects.toThrow();
  });

  it("refuses bad input before any query", async () => {
    const f = fakePool();
    await expect(pgDecisionLogStore(f.pool).list("", {})).rejects.toThrow();
    await expect(pgDecisionLogStore(f.pool).list("p1", { limit: 1e9 })).rejects.toThrow();
    expect(f.calls).toHaveLength(0);
  });
});

describe("migration 0039_decision_log", () => {
  const url = new URL("../migrations/0039_decision_log.sql", import.meta.url);
  const sql = existsSync(url) ? readFileSync(url, "utf8") : "";
  const code = sql.replace(/--[^\n]*/g, "");
  const view = /CREATE OR REPLACE VIEW app\.decision_log AS([\s\S]*?);/.exec(code)?.[1] ?? "";
  const branches = view.split(/\bUNION ALL\b/);
  const COLUMNS = ["project_id", "source", "source_id", "at", "gate", "status", "report_id", "section_id", "value", "reason", "version", "created_by"];

  it("is the next number after 0038 and the only 0039", () => {
    expect(readdirSync(new URL("../migrations/", import.meta.url)).filter((f) => f.startsWith("0039_"))).toEqual(["0039_decision_log.sql"]);
  });

  it("creates the view and no table, index or writer", () => {
    expect(view).not.toBe("");
    expect(code).not.toMatch(/CREATE TABLE|CREATE INDEX|INSERT|UPDATE|DELETE|TRIGGER|FUNCTION/i);
  });

  it("unions exactly the three sources, decided inbox items only", () => {
    expect(branches).toHaveLength(3);
    expect(branches[0]).toMatch(/FROM app\.inbox_items WHERE status <> 'open' AND decided_at IS NOT NULL/);
    expect(branches[1]).toMatch(/FROM app\.report_feedback\s*$/);
    expect(branches[2]).toMatch(/FROM app\.briefs\s*$/);
  });

  it("names exactly the D5 step 1 columns, ids, enums and times", () => {
    const first = /SELECT([\s\S]*?)FROM/.exec(branches[0]!)?.[1] ?? "";
    const names = first.split(",").map((p) => /\bAS\s+([a-z_]+)\s*$/i.exec(p.trim())?.[1] ?? p.trim());
    expect(names).toEqual(COLUMNS);
    for (const b of branches) expect((/SELECT([\s\S]*?)FROM/.exec(b)?.[1] ?? "").split(",")).toHaveLength(COLUMNS.length);
  });

  it("selects no free-text or jsonb column from any base table", () => {
    expect(view).not.toMatch(/\b(detail|resume|content|decided_by|run_kind|run_id|body|gaps|counts)\b/);
    expect(view).not.toMatch(/jsonb|json\b|::json|SELECT \*|\.\*/i);
  });
});
