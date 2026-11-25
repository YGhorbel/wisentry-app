// Founder chat step 2: one contract for every DecisionLogStore, run on the memory fake (decision-log-shared.test.ts) and on the
// app.decision_log view in Postgres (decision-log-shared-pg.test.ts). Not a test file on its own. Rows are written through the real
// sources (an InboxStore, report feedback, Brief versions) in April 2001 under fresh project ids from `project()`; `reset` clears them.
// `log` and `inbox` are read on every call, so a target may swap them in `reset`.
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_LIMIT, MAX_LIMIT, type Decision, type DecisionLogStore } from "../src/decisions/store";
import type { FeedbackRow, BriefRow } from "../src/decisions/store-memory";
import type { GatePayload } from "../src/inbox/schema";
import type { InboxStore } from "../src/inbox/store";

export type DecisionLogTarget = {
  log: DecisionLogStore;
  inbox: InboxStore;
  /** Writes one report feedback row (and the report it points at, where the store needs one). Returns the row id as the log shows it. */
  feedback: (row: Omit<FeedbackRow, "id" | "reportId">) => Promise<{ id: string; reportId: string }>;
  /** Writes one Brief version. Returns the row id as the log shows it. */
  brief: (row: Omit<BriefRow, "id">) => Promise<string>;
  project: (tag: string) => string;
  reset: () => Promise<void>;
};

const DAY = 24 * 3600_000;
const T = (m: number) => new Date(Date.UTC(2001, 3, 2, 9, m));
const quote: GatePayload = { gate: "quote", detail: { calls: 3, usd: 0.75 }, resume: { kind: "none", actions: ["approve", "decline"] } };
const EMAIL = "founder@example.com";
const IDEA = "an idea in free text";

export function runDecisionLogContract(name: string, make: () => DecisionLogTarget | null) {
  const t = make();
  describe.skipIf(!t)(`DecisionLogStore contract: ${name}`, () => {
    // describe.skipIf still runs this body when t is null, so read t lazily, only inside hooks and tests.
    afterEach(async () => { await t!.reset(); });
    let runs = 0;
    const open = async (p: string, at: Date, payload: GatePayload = quote) =>
      (await t!.inbox.open({ projectId: p, runKind: "report", runId: `r-${++runs}`, now: at, ...payload })).id;
    const decided = async (p: string, at: Date, status: "approved" | "declined" = "approved") => {
      const id = await open(p, T(0));
      expect(await t!.inbox.decide(p, id, status, EMAIL, at)).toBe(true);
      return id;
    };
    /** One of each source: a decided item (T10), an open one, feedback (T5) and a Brief version (T3). */
    const seed = async (p: string) => {
      const item = await decided(p, T(10));
      const pending = await open(p, T(1));
      const fb = await t!.feedback({ projectId: p, sectionId: "audience", value: "down", reason: "unclear", createdAt: T(5) });
      const brief = await t!.brief({ projectId: p, version: 1, createdBy: "site", createdAt: T(3), content: { product: IDEA } });
      return { item, pending, fb, brief };
    };

    it("shows a decided item, feedback and a Brief version newest first, with exact fields, and never the open item", async () => {
      const p = t!.project("seed");
      const s = await seed(p);
      expect(await t!.log.list(p)).toEqual([
        { source: "inbox", projectId: p, id: s.item, at: T(10), gate: "quote", status: "approved" },
        { source: "report_feedback", projectId: p, id: s.fb.id, at: T(5), reportId: s.fb.reportId, sectionId: "audience", value: "down", reason: "unclear" },
        { source: "brief", projectId: p, id: s.brief, at: T(3), version: 1, createdBy: "site" },
      ]);
    });

    it("carries no decided_by, detail, resume or Brief content into any row", async () => {
      const p = t!.project("leak");
      await seed(p);
      expect(JSON.stringify(await t!.log.list(p))).not.toMatch(/founder@example\.com|free text|usd|calls|detail|resume|content|decidedBy/);
    });

    it("declined, expired and cancelled items are decisions too", async () => {
      const p = t!.project("closed");
      const no = await decided(p, T(20), "declined");
      const late = await open(p, T(0));
      const dropped = await open(p, T(0), { gate: "day_cap", detail: {}, resume: { kind: "none", actions: ["dismiss"] } });
      expect(await t!.inbox.decide(p, dropped, "cancelled", "system", T(21))).toBe(true);
      const due = await t!.inbox.expireDue(new Date(T(0).getTime() + 8 * DAY));
      expect(due.map((i) => i.id)).toContain(late);
      const rows = (await t!.log.list(p)).filter((d): d is Extract<Decision, { source: "inbox" }> => d.source === "inbox");
      expect(rows.find((d) => d.id === no)).toMatchObject({ status: "declined", at: T(20) });
      expect(rows.find((d) => d.id === dropped)).toMatchObject({ status: "cancelled", gate: "day_cap", at: T(21) });
      expect(rows.find((d) => d.id === late)).toMatchObject({ status: "expired" });
      expect(rows).toHaveLength(3);
    });

    it("an item put back to open leaves the log", async () => {
      const p = t!.project("reopen");
      const s = await seed(p);
      await t!.inbox.reopen(p, s.item);
      expect((await t!.log.list(p)).map((d) => d.source)).toEqual(["report_feedback", "brief"]);
    });

    it("breaks a tie in time by source ascending, then id descending in byte order", async () => {
      const p = t!.project("tie");
      const briefs = [];
      for (let v = 1; v <= 3; v++) briefs.push(await t!.brief({ projectId: p, version: v, createdBy: "user", createdAt: T(7) }));
      const fb = await t!.feedback({ projectId: p, sectionId: "executive", value: "up", reason: null, createdAt: T(7) });
      const item = await decided(p, T(7));
      const out = await t!.log.list(p);
      const bytes = (a: string, b: string) => (a === b ? 0 : a < b ? 1 : -1);
      expect(out.map((d) => [d.source, d.id])).toEqual([
        ...[...briefs].sort(bytes).map((id) => ["brief", id]),
        ["inbox", item],
        ["report_feedback", fb.id],
      ]);
    });

    it("never returns another project's rows", async () => {
      const a = t!.project("a"), b = t!.project("b");
      await seed(a);
      const sb = await seed(b);
      const out = await t!.log.list(a);
      expect(out).toHaveLength(3);
      expect(out.every((d) => d.projectId === a)).toBe(true);
      expect(JSON.stringify(out)).not.toContain(sb.fb.reportId);
      expect(await t!.log.list(t!.project("none"))).toEqual([]);
    });

    it("returns the newest 50 by default and honours a smaller limit", async () => {
      const p = t!.project("limit");
      for (let v = 1; v <= DEFAULT_LIMIT + 5; v++) await t!.brief({ projectId: p, version: v, createdBy: "user", createdAt: new Date(T(0).getTime() + v * 1000) });
      const all = await t!.log.list(p);
      expect(all).toHaveLength(DEFAULT_LIMIT);
      expect(all[0]).toMatchObject({ version: DEFAULT_LIMIT + 5 });
      expect(all.at(-1)).toMatchObject({ version: 6 });
      expect((await t!.log.list(p, { limit: 2 })).map((d) => d.source === "brief" && d.version)).toEqual([DEFAULT_LIMIT + 5, DEFAULT_LIMIT + 4]);
    });

    it("refuses an empty project id and a limit outside 1 to the max", async () => {
      const p = t!.project("bad");
      await expect(t!.log.list("")).rejects.toThrow();
      await expect(t!.log.list(p, { limit: 0 })).rejects.toThrow();
      await expect(t!.log.list(p, { limit: MAX_LIMIT + 1 })).rejects.toThrow();
      await expect(t!.log.list(p, { limit: 1.5 })).rejects.toThrow();
    });
  });
}
