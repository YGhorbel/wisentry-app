// Founder chat step 9: the read-only decision_log tool, the project's last decisions as ids, enums and dates with valid-from and
// valid-to. Fakes only: the memory decision-log store and a lying store. No model, no network, no database.
import { describe, expect, it, vi } from "vitest";
import { RequestContext } from "@mastra/core/request-context";
import type { Decision, DecisionLogStore } from "../src/decisions/store";
import { memoryDecisionLogStore, type BriefRow, type FeedbackRow } from "../src/decisions/store-memory";
import type { InboxItem } from "../src/inbox/schema";
import { readMemory } from "../src/studio/memory";
import {
  createDecisionLogTool, DECISION_LOG_ID, DECISION_LOG_MODEL_ROWS, DecisionLogToolOutput, withValidity, type DecisionLogToolDeps,
} from "../src/chat/decision-log-tool";

const CANARY = "CANARY-founder@example.com-my secret idea";
const T = (s: number) => new Date(Date.UTC(2026, 10, 18, 9, 0, s));
const RPT = "rpt_abcdefghij0123456789";
const inb = (n: number) => `inb_${String(n).padStart(20, "0")}`;
const inbox = (o: Partial<InboxItem> & { id: string; projectId: string }): InboxItem => ({
  gate: "quote", detail: { note: CANARY }, resume: { kind: "none", actions: ["approve", "decline"] }, status: "approved", decidedAt: T(10), decidedBy: CANARY,
  runKind: "report", runId: "r1", createdAt: T(0), expiresAt: T(59), ...o,
});
const feedback = (o: Partial<FeedbackRow> & { id: number; projectId: string }): FeedbackRow => ({ reportId: RPT, sectionId: "audience", value: "down", reason: "unclear", createdAt: T(5), ...o });
const brief = (o: Partial<BriefRow> & { id: number; projectId: string }): BriefRow => ({ version: 1, createdBy: "site", createdAt: T(1), content: { product: CANARY }, ...o });

const KEY = "chatProject";
const projectOf: DecisionLogToolDeps["projectOf"] = (rc) => {
  const v = rc?.get(KEY);
  return typeof v === "string" && v !== "" ? v : null;
};
const ctx = (p?: string) => {
  const requestContext = new RequestContext();
  if (p) requestContext.set(KEY, p);
  return { requestContext };
};
type Run = { execute: (i: unknown, c: unknown) => Promise<unknown>; toModelOutput?: (o: unknown) => unknown; id: string };
const asRun = (t: unknown) => t as Run;

function fixture() {
  return memoryDecisionLogStore({
    inbox: [inbox({ id: inb(1), projectId: "p1", decidedAt: T(30), gate: "day_cap", status: "declined" })],
    feedback: [
      feedback({ id: 11, projectId: "p1", createdAt: T(5), value: "down" }),
      feedback({ id: 12, projectId: "p1", createdAt: T(20), value: "up", reason: null }),
      feedback({ id: 13, projectId: "p1", createdAt: T(20), sectionId: "geography", value: "down" }),
      feedback({ id: 9, projectId: "p1", createdAt: T(20), sectionId: "geography", value: "up", reason: null }),
      feedback({ id: 99, projectId: "p2", createdAt: T(40), value: "up", reason: null }),
    ],
    briefs: [
      brief({ id: 1, projectId: "p1", version: 1, createdAt: T(1) }),
      brief({ id: 2, projectId: "p1", version: 2, createdAt: T(3), createdBy: "user" }),
      brief({ id: 3, projectId: "p1", version: 3, createdAt: T(8) }),
      brief({ id: 50, projectId: "p2", version: 4, createdAt: T(2) }),
    ],
  });
}

describe("withValidity", () => {
  it("gives each row its valid-from and valid-to (AC6)", async () => {
    const entries = withValidity(await readMemory({ decisions: fixture() }, "p1"));
    const by = (source: string, id: string) => entries.find((e) => e.row.source === source && e.row.id === id);
    for (const e of entries) expect(e.validFrom).toBe(e.row.at);
    // Briefs: each version is valid until the next version.
    expect(by("brief", "1")?.validTo).toBe(T(3).toISOString());
    expect(by("brief", "2")?.validTo).toBe(T(8).toISOString());
    expect(by("brief", "3")?.validTo).toBeNull();
    // Feedback: a newer vote on the same report section supersedes the older one.
    expect(by("report_feedback", "11")?.validTo).toBe(T(20).toISOString());
    expect(by("report_feedback", "12")?.validTo).toBeNull();
    // A tie on time goes to the higher id, compared as a number (9 is older than 13).
    expect(by("report_feedback", "9")?.validTo).toBe(T(20).toISOString());
    expect(by("report_feedback", "13")?.validTo).toBeNull();
    // Inbox decisions are never superseded.
    expect(by("inbox", inb(1))?.validTo).toBeNull();
    expect(entries).toHaveLength(8);
  });

  it("does not let one report's vote supersede another report's", () => {
    const rows = withValidity({ rows: [
      { source: "report_feedback", id: "2", at: T(9).toISOString(), reportId: "rpt_zzzzzzzzzz0123456789", sectionId: "audience", value: "up", reason: null },
      { source: "report_feedback", id: "1", at: T(1).toISOString(), reportId: RPT, sectionId: "audience", value: "down", reason: "unclear" },
    ] });
    expect(rows.map((e) => e.validTo)).toEqual([null, null]);
  });
});

describe("decision_log tool", () => {
  it("has the literal id the registry expects", () => {
    expect(DECISION_LOG_ID).toBe("decision_log");
    expect(asRun(createDecisionLogTool({ memory: { decisions: fixture() }, projectOf })).id).toBe("decision_log");
  });

  it("returns ids, enums and dates only: no canary and no key outside the schema (AC6)", async () => {
    const tool = asRun(createDecisionLogTool({ memory: { decisions: fixture() }, projectOf }));
    const out = await tool.execute({}, ctx("p1"));
    expect(DecisionLogToolOutput.safeParse(out).success).toBe(true);
    expect(JSON.stringify(out)).not.toContain("CANARY");
    expect(JSON.stringify(out)).not.toContain("example.com");
    const model = tool.toModelOutput?.(out);
    expect(JSON.stringify(model)).not.toContain("CANARY");
    const keys = new Set<string>();
    for (const e of (out as { entries: Array<{ row: Record<string, unknown> }> }).entries) for (const k of Object.keys(e.row)) keys.add(k);
    expect([...keys].sort()).toEqual(["at", "createdBy", "gate", "id", "reason", "reportId", "sectionId", "source", "status", "value", "version"]);
  });

  it("drops a key a lying store adds, and another project's rows", async () => {
    const lying: Pick<DecisionLogStore, "list"> = { list: async () => [
      { source: "brief", projectId: "p1", id: "8", at: T(8), version: 1, createdBy: "site", content: CANARY } as unknown as Decision,
      { source: "brief", projectId: "p2", id: "9", at: T(9), version: 2, createdBy: "site" },
    ] };
    const out = await asRun(createDecisionLogTool({ memory: { decisions: lying }, projectOf })).execute({}, ctx("p1"));
    expect(JSON.stringify(out)).not.toContain("CANARY");
    expect((out as { entries: Array<{ row: { id: string } }> }).entries.map((e) => e.row.id)).toEqual(["8"]);
  });

  it("shows the model current rows only, at most 20, with the counts (finding 13)", async () => {
    const tool = asRun(createDecisionLogTool({ memory: { decisions: fixture() }, projectOf }));
    const model = tool.toModelOutput?.(await tool.execute({}, ctx("p1"))) as { type: string; value: { current: Array<Record<string, unknown>>; total: number; superseded: number } };
    expect(model.type).toBe("json");
    expect(model.value.total).toBe(8);
    expect(model.value.superseded).toBe(4);
    expect(model.value.current.map((r) => `${r.source}:${r.id}`)).toEqual(["inbox:" + inb(1), "report_feedback:13", "report_feedback:12", "brief:3"]);
    for (const r of model.value.current) expect(r).not.toHaveProperty("validFrom");

    expect(DECISION_LOG_MODEL_ROWS).toBe(20);
    const many: Pick<DecisionLogStore, "list"> = { list: async (projectId) =>
      Array.from({ length: 30 }, (_, i) => ({ source: "inbox" as const, projectId, id: inb(i + 1), at: T(i), gate: "quote" as const, status: "approved" as const })) };
    const big = asRun(createDecisionLogTool({ memory: { decisions: many }, projectOf }));
    const view = big.toModelOutput?.(await big.execute({}, ctx("p1"))) as { value: { current: unknown[]; total: number; superseded: number } };
    expect(view.value.current).toHaveLength(20);
    expect(view.value).toMatchObject({ total: 30, superseded: 0 });
  });

  it("returns no_project without reading the store when the context has no project", async () => {
    const list = vi.fn(async () => [] as Decision[]);
    const tool = asRun(createDecisionLogTool({ memory: { decisions: { list } }, projectOf }));
    expect(await tool.execute({}, ctx())).toEqual({ error: "no_project" });
    expect(await tool.execute({}, undefined)).toEqual({ error: "no_project" });
    expect(list).not.toHaveBeenCalled();
    expect(tool.toModelOutput?.({ error: "no_project" })).toEqual({ type: "json", value: { error: "no_project" } });
  });

  it("refuses any input field", async () => {
    const tool = asRun(createDecisionLogTool({ memory: { decisions: fixture() }, projectOf }));
    const list = vi.fn(async () => [] as Decision[]);
    const strict = asRun(createDecisionLogTool({ memory: { decisions: { list } }, projectOf }));
    const out = await strict.execute({ projectId: "p2" }, ctx("p1"));
    expect(out).toMatchObject({ error: true });
    expect(list).not.toHaveBeenCalled();
    expect(await tool.execute({}, ctx("p1"))).toHaveProperty("entries");
  });
});
