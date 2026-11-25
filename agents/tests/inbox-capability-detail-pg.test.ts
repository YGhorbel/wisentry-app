// Q3b (#265): 0052 on a database that already holds rows written under 0051, when a capability_request topic was a free slug (the old
// stand-in regex). Each case runs 0052 inside a transaction on a 0051-shaped table and rolls back, so the migrated schema is left as it
// was. Needs DATABASE_URL and the migrated schema (npm run db:migrate, through 0052), otherwise skipped. Rows use a pgtest-cdetail- id.
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { CapabilityDetail, newInboxId } from "../src/inbox/schema";

const sql0052 = readFileSync(new URL("../migrations/0052_inbox_capability_detail.sql", import.meta.url), "utf8");
const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
if (pool) afterAll(async () => { await pool.end(); });

const PREFIX = "pgtest-cdetail-";
const five = (over: Record<string, unknown> = {}) => ({ topic_id: "revenue", gap_type: "not_known_yet", widget_group: "none", closest_widget_id: "none", reason: "no_match", ...over });
type Row = { id: string; gate: string; detail: Record<string, unknown>; outcome?: string };
const row = (gate: string, detail: Record<string, unknown>, outcome?: string): Row => ({ id: newInboxId(), gate, detail, outcome });

/** Rolls the table back to its 0051 shape, writes the old rows, runs 0052, hands the client to `check`, then rolls everything back. */
async function under0051(rows: Row[], check: (c: pg.PoolClient) => Promise<void>) {
  const c = await pool!.connect();
  try {
    await c.query("BEGIN");
    await c.query("ALTER TABLE app.inbox_items DROP CONSTRAINT IF EXISTS inbox_items_capability_detail_check");
    for (const [i, r] of rows.entries())
      await c.query(
        `INSERT INTO app.inbox_items (id, project_id, gate, detail, resume, run_kind, run_id, created_at, expires_at, outcome, outcome_at)
         VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,'chat_capability',$6,now(),now() + interval '7 days',$7::text,CASE WHEN $7::text IS NULL THEN NULL ELSE now() END)`,
        [r.id, `${PREFIX}p${i}`, r.gate, JSON.stringify(r.detail), JSON.stringify({ kind: "none", actions: ["dismiss"] }), `r${i}`, r.outcome ?? null],
      );
    await c.query(sql0052);
    await check(c);
  } finally {
    await c.query("ROLLBACK");
    c.release();
  }
}
const detailOf = async (c: pg.PoolClient, id: string) => (await c.query("SELECT detail, outcome FROM app.inbox_items WHERE id = $1", [id])).rows[0];

describe.skipIf(!pool)("0052 over rows written under 0051 (needs DATABASE_URL and the migrated schema)", () => {
  it("maps a free topic slug to 'other' and validates the CHECK", async () => {
    const free = row("capability_request", five({ topic_id: "pricing" }));
    const seen = row("capability_request", five({ topic_id: "churn", widget_group: "customers", closest_widget_id: "persona-cards", reason: "not_showable" }), "seen");
    await under0051([free, seen], async (c) => {
      expect((await detailOf(c, free.id)).detail).toEqual(five({ topic_id: "other" }));
      const s = await detailOf(c, seen.id);
      expect(s.detail).toEqual(five({ topic_id: "other", widget_group: "customers", closest_widget_id: "persona-cards", reason: "not_showable" }));
      expect(s.outcome).toBe("seen");
      expect(CapabilityDetail.safeParse(s.detail).success).toBe(true);
      const v = await c.query("SELECT convalidated FROM pg_constraint WHERE conname = 'inbox_items_capability_detail_check'");
      expect(v.rows[0]?.convalidated).toBe(true);
    });
  });
  it("keeps an enum topic as it was", async () => {
    const ok = row("capability_request", five({ topic_id: "why" }));
    await under0051([ok], async (c) => { expect((await detailOf(c, ok.id)).detail).toEqual(five({ topic_id: "why" })); });
  });
  it("drops a key beyond the five, so no stray text survives", async () => {
    const extra = row("capability_request", { ...five(), note: "vegan-dog-treats" });
    await under0051([extra], async (c) => { expect((await detailOf(c, extra.id)).detail).toEqual(five()); });
  });
  it("leaves other gates' detail untouched", async () => {
    const alert = row("alert", { topic_id: "anything-goes" });
    await under0051([alert], async (c) => { expect((await detailOf(c, alert.id)).detail).toEqual({ topic_id: "anything-goes" }); });
  });
  it("still fails loudly on a row missing an enum key: it invents no value", async () => {
    const { reason: _r, ...missing } = five();
    await expect(under0051([row("capability_request", missing)], async () => {})).rejects.toThrow(/inbox_items_capability_detail_check/);
  });
});
