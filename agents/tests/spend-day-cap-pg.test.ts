// H20: the Postgres spend store's day caps and migration 0036, checked on SQL text with a fake pool. No database runs here.
import { readFileSync } from "node:fs";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { GATES } from "../src/inbox/schema";
import { pgSpendStore } from "../src/spend/store-pg";

type Call = { text: string; params: unknown[] };
const DAY_FROM = "2026-11-18T00:00:00.000Z", DAY_TO = "2026-11-19T00:00:00.000Z";
const NOW = new Date("2026-11-18T09:00:00Z");

/** `sumFor` answers every `sum(usd)` query; `limitRows` answers reads of app.project_limits. */
function fakePool(sumFor: (c: Call) => number = () => 0, limitRows: unknown[] = []) {
  const calls: Call[] = [];
  const query = async (text: string, params: unknown[] = []) => {
    const c = { text, params }; calls.push(c);
    if (/sum\(usd\)/.test(text)) return { rows: [{ s: String(sumFor(c)) }], rowCount: 1 };
    if (/FROM app\.project_limits/.test(text)) return { rows: limitRows, rowCount: limitRows.length };
    return { rows: [], rowCount: 0 };
  };
  return { calls, pool: { query, connect: async () => ({ query, release: () => {} }) } as unknown as pg.Pool };
}
const isDay = (c: Call) => c.params[0] === DAY_FROM && c.params[1] === DAY_TO;
const forProject = (c: Call) => /project_id = \$3/.test(c.text) || /project_id = \$2/.test(c.text);
const args = (usd: number, projectDayCapUsd = 1, totalDayCapUsd = 10) => ({ runId: "r1", projectId: "p1", usd, day: "2026-11-18", projectDayCapUsd, totalDayCapUsd, month: "2026-11", projectCapUsd: 5, totalCapUsd: 50, now: NOW, ttlMs: 3_600_000 });

describe("pgSpendStore day caps", () => {
  it("refuses over the project day cap inside the lock, before any month query, and rolls back without a hold", async () => {
    const f = fakePool((c) => (/spend_events/.test(c.text) && isDay(c) && forProject(c) ? 0.5 : 0));
    expect(await pgSpendStore(f.pool).hold(args(0.75))).toEqual({ ok: false, reason: "day_cap" });
    const texts = f.calls.map((c) => c.text);
    expect(texts.indexOf("SELECT pg_advisory_xact_lock(hashtext('app.spend_hold'))")).toBeGreaterThan(0);
    expect(texts.at(-1)).toBe("ROLLBACK");
    expect(texts.some((t) => /INSERT INTO app\.spend_holds/.test(t))).toBe(false);
    expect(f.calls.some((c) => c.params[0] === "2026-11-01T00:00:00.000Z")).toBe(false); // no month sum was needed
  });
  it("refuses with total_day_cap when today's spend across projects is over", async () => {
    const f = fakePool((c) => (/spend_events/.test(c.text) && isDay(c) && !forProject(c) ? 9.5 : 0));
    expect(await pgSpendStore(f.pool).hold(args(0.75))).toEqual({ ok: false, reason: "total_day_cap" });
  });
  it("names total_day_cap when the project day cap and the total day cap are both full (H21c)", async () => {
    const f = fakePool((c) => (/spend_events/.test(c.text) && isDay(c) ? (forProject(c) ? 1 : 10) : 0));
    expect(await pgSpendStore(f.pool).hold(args(0.1))).toEqual({ ok: false, reason: "total_day_cap" });
  });
  it("counts live holds toward the day", async () => {
    const f = fakePool((c) => (/spend_holds/.test(c.text) && forProject(c) ? 0.75 : 0));
    expect(await pgSpendStore(f.pool).hold(args(0.75))).toEqual({ ok: false, reason: "day_cap" });
  });
  it("checks total day, project day, project month, total month, then inserts the hold and commits", async () => {
    const f = fakePool();
    expect(await pgSpendStore(f.pool).hold(args(0.75))).toEqual({ ok: true });
    const events = f.calls.filter((c) => /FROM app\.spend_events/.test(c.text));
    expect(events.map((c) => [c.params[0], c.params[2] ?? null])).toEqual([
      [DAY_FROM, null], [DAY_FROM, "p1"], ["2026-11-01T00:00:00.000Z", "p1"], ["2026-11-01T00:00:00.000Z", null],
    ]);
    expect(events.every((c) => /at >= \$1 AND at < \$2/.test(c.text))).toBe(true);
    expect(f.calls.at(-1)!.text).toBe("COMMIT");
  });
  it("reads the day limit and only the raise of the asked UTC day", async () => {
    const f = fakePool(undefined, [{ max_usd_day: "3.00", raise: "1.00" }]);
    expect(await pgSpendStore(f.pool).dayLimit("p1", "2026-11-18")).toEqual({ maxUsd: 3, raiseUsd: 1 });
    expect(f.calls[0]!.text).toMatch(/CASE WHEN day_raise_on = \$2::date THEN day_raise_usd ELSE 0 END AS raise FROM app\.project_limits WHERE project_id = \$1/);
    expect(f.calls[0]!.params).toEqual(["p1", "2026-11-18"]);
    expect(await pgSpendStore(fakePool(undefined, [{ max_usd_day: null, raise: "0" }]).pool).dayLimit("p1", "2026-11-18")).toEqual({ raiseUsd: 0 });
    expect(await pgSpendStore(fakePool().pool).dayLimit("p1", "2026-11-18")).toEqual({ raiseUsd: 0 });
  });
  it("adds a raise to the same day, and starts again on a new day, in one upsert", async () => {
    const f = fakePool();
    await pgSpendStore(f.pool).raiseDay("p1", "2026-11-18", 1);
    expect(f.calls[0]!.text).toMatch(/INSERT INTO app\.project_limits \(project_id, day_raise_usd, day_raise_on\) VALUES \(\$1,\$3,\$2::date\) ON CONFLICT \(project_id\) DO UPDATE SET day_raise_usd = CASE WHEN app\.project_limits\.day_raise_on = EXCLUDED\.day_raise_on THEN app\.project_limits\.day_raise_usd \+ EXCLUDED\.day_raise_usd ELSE EXCLUDED\.day_raise_usd END/);
    expect(f.calls[0]!.params).toEqual(["p1", "2026-11-18", 1]);
  });
  it("a row with only day settings has no month limit", async () => {
    expect(await pgSpendStore(fakePool(undefined, [{ max_usd_month: null }]).pool).limit("p1")).toBeUndefined();
    expect(await pgSpendStore(fakePool(undefined, [{ max_usd_month: "12.50" }]).pool).limit("p1")).toBe(12.5);
  });
  it("sums one project's day and all projects' day over the UTC day", async () => {
    const f = fakePool(() => 0.4);
    expect(await pgSpendStore(f.pool).daySpend("p1", "2026-11-18")).toBeCloseTo(0.4, 6);
    expect(await pgSpendStore(f.pool).totalDaySpend("2026-11-18")).toBeCloseTo(0.4, 6);
    expect(f.calls.map((c) => c.params)).toEqual([[DAY_FROM, DAY_TO, "p1"], [DAY_FROM, DAY_TO]]);
  });
});

describe("migration 0036_spend_day_cap", () => {
  const sql = readFileSync(new URL("../migrations/0036_spend_day_cap.sql", import.meta.url), "utf8");
  it("adds the day columns idempotently and lets a row hold only day settings", () => {
    expect(sql).toMatch(/ALTER TABLE app\.project_limits ALTER COLUMN max_usd_month DROP NOT NULL;/);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS max_usd_day numeric\(10,2\) NULL CHECK \(max_usd_day >= 0\)/);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS day_raise_usd numeric\(10,2\) NOT NULL DEFAULT 0 CHECK \(day_raise_usd >= 0\)/);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS day_raise_on date NULL/);
  });
  it("widens the inbox gate CHECK to the gates of its day (0050 adds capability_request, see inbox-gate-pg.test.ts)", () => {
    expect(sql).toMatch(/DROP CONSTRAINT IF EXISTS inbox_items_gate_check;/);
    const m = sql.match(/inbox_items_gate_check CHECK \(gate IN \(([^)]*)\)\)/);
    expect(m?.[1]!.split(",").map((s) => s.trim().replace(/'/g, ""))).toEqual(GATES.filter((g) => g !== "capability_request"));
  });
});
