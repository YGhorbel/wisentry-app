// Linkup day caps (#192 Q5): the Postgres spend store's Linkup grant and migration 0047, checked on SQL text with a fake pool. No database runs here.
import { readFileSync } from "node:fs";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { pgSpendStore } from "../src/spend/store-pg";

type Call = { text: string; params: unknown[] };
const NOW = new Date("2026-11-18T09:00:00Z");
const forProject = (c: Call) => /project_id = \$\d/.test(c.text);

/** `linkupFor` answers the Linkup sums (spend_events with vendor, or spend_holds linkup_usd); every other sum is 0. */
function fakePool(linkupFor: (c: Call) => number = () => 0) {
  const calls: Call[] = [];
  const query = async (text: string, params: unknown[] = []) => {
    const c = { text, params }; calls.push(c);
    if (/sum\(linkup_usd\)/.test(text) || (/sum\(usd\)/.test(text) && /vendor = 'linkup'/.test(text))) return { rows: [{ s: String(linkupFor(c)) }], rowCount: 1 };
    if (/sum\(usd\)/.test(text)) return { rows: [{ s: "0" }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  };
  return { calls, pool: { query, connect: async () => ({ query, release: () => {} }) } as unknown as pg.Pool };
}
const args = (usd: number, linkup?: { projectDayCapUsd: number; totalDayCapUsd: number }) => ({
  runId: "r1", projectId: "p1", usd, day: "2026-11-18", projectDayCapUsd: 1, totalDayCapUsd: 10, month: "2026-11", projectCapUsd: 5, totalCapUsd: 50, now: NOW, ttlMs: 3_600_000,
  ...(linkup ? { linkup } : {}),
});
const LINKUP = { projectDayCapUsd: 1, totalDayCapUsd: 10 };

describe("pgSpendStore Linkup grant", () => {
  it("grants Linkup room inside the lock from today's Linkup spend and live grants, and stores it on the hold", async () => {
    const f = fakePool((c) => (/spend_events/.test(c.text) && forProject(c) ? 0.6 : /spend_holds/.test(c.text) && forProject(c) ? 0.2 : 0));
    expect(await pgSpendStore(f.pool).hold(args(0.5, LINKUP))).toEqual({ ok: true, linkup: { usd: 0.2, reason: "linkup_day_cap" } });
    const texts = f.calls.map((c) => c.text);
    const lock = texts.indexOf("SELECT pg_advisory_xact_lock(hashtext('app.spend_hold'))");
    const firstLinkup = texts.findIndex((t) => /vendor = 'linkup'/.test(t));
    expect(lock).toBeGreaterThan(0);
    expect(firstLinkup).toBeGreaterThan(lock);
    const ins = f.calls.find((c) => /INSERT INTO app\.spend_holds/.test(c.text))!;
    expect(ins.text).toMatch(/linkup_usd/);
    expect(ins.params).toContain(0.2);
    expect(texts.at(-1)).toBe("COMMIT");
  });
  it("names the overall Linkup cap when it has less room", async () => {
    const f = fakePool((c) => (/spend_events/.test(c.text) && !forProject(c) ? 9.9 : 0));
    expect(await pgSpendStore(f.pool).hold(args(0.5, LINKUP))).toEqual({ ok: true, linkup: { usd: 0.1, reason: "linkup_total_day_cap" } });
  });
  it("without Linkup caps reads no Linkup sums and stores a zero grant", async () => {
    const f = fakePool();
    expect(await pgSpendStore(f.pool).hold(args(0.5))).toEqual({ ok: true });
    expect(f.calls.some((c) => /vendor = 'linkup'|linkup_usd\)/.test(c.text))).toBe(false);
    expect(f.calls.find((c) => /INSERT INTO app\.spend_holds/.test(c.text))!.params).toContain(0);
  });
  it("writes and reads the vendor of an event", async () => {
    const f = fakePool();
    await pgSpendStore(f.pool).append({ projectId: "p1", runKind: "listener", runId: "r1", kind: "paid", vendor: "linkup", inputTokens: 0, outputTokens: 0, usd: 0.005, at: NOW });
    const ins = f.calls.find((c) => /INSERT INTO app\.spend_events/.test(c.text))!;
    expect(ins.text).toMatch(/vendor/);
    expect(ins.params.at(-1)).toBe("linkup");
    await pgSpendStore(f.pool).append({ projectId: "p1", runKind: "visibility", runId: "r2", kind: "paid", inputTokens: 0, outputTokens: 0, usd: 0.02, at: NOW });
    expect(f.calls.filter((c) => /INSERT INTO app\.spend_events/.test(c.text))[1].params.at(-1)).toBeNull();
  });
});

describe("migration 0047", () => {
  const sql = readFileSync(new URL("../migrations/0047_linkup_day_caps.sql", import.meta.url), "utf8");
  it("adds the vendor to events and the Linkup grant to holds, idempotent", () => {
    expect(sql).toMatch(/ALTER TABLE app\.spend_events ADD COLUMN IF NOT EXISTS vendor text NULL CHECK \(vendor IN \('linkup'\)\)/);
    expect(sql).toMatch(/ALTER TABLE app\.spend_holds ADD COLUMN IF NOT EXISTS linkup_usd numeric\(12,6\) NOT NULL DEFAULT 0 CHECK \(linkup_usd >= 0\)/);
    expect(sql).not.toMatch(/DROP|UPDATE app\./i);
  });
});
