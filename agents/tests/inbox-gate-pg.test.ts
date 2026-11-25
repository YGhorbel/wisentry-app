// Founder chat step 7: migration 0050 adds the capability_request gate to the app.inbox_items CHECK. The SQL text is checked always; the CHECK
// itself only with DATABASE_URL and the migrated schema (npm run db:migrate, through 0050), otherwise skipped. Rows use a pgtest-gate- project id.
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GATES, newInboxId } from "../src/inbox/schema";

const sql = readFileSync(new URL("../migrations/0050_inbox_capability_request_gate.sql", import.meta.url), "utf8");

describe("migration 0050_inbox_capability_request_gate", () => {
  it("drops and re-adds the gate CHECK idempotently with exactly the gates in the schema", () => {
    expect(GATES).toContain("capability_request");
    expect(sql).toMatch(/ALTER TABLE app\.inbox_items DROP CONSTRAINT IF EXISTS inbox_items_gate_check;/);
    const m = sql.match(/inbox_items_gate_check\s+CHECK \(gate IN \(([^)]*)\)\)/);
    expect(m?.[1]!.split(",").map((s) => s.trim().replace(/'/g, ""))).toEqual([...GATES]);
  });
  it("touches only the gate CHECK", () => {
    const statements = sql.split("\n").filter((l) => l.trim() && !l.startsWith("--")).join(" ").split(";").map((s) => s.trim()).filter(Boolean);
    expect(statements).toHaveLength(2);
    for (const s of statements) expect(s).toMatch(/^ALTER TABLE app\.inbox_items (DROP|ADD) CONSTRAINT (IF EXISTS )?inbox_items_gate_check/);
  });
});

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
const PREFIX = "pgtest-gate-";
const clear = async () => { await pool!.query("DELETE FROM app.inbox_items WHERE project_id LIKE $1", [`${PREFIX}%`]); };
if (pool) { beforeAll(clear); afterAll(async () => { await clear(); await pool.end(); }); }

// A capability_request row must carry the closed detail since 0052; other gates keep '{}'.
const CAPABILITY_DETAIL = { topic_id: "why", gap_type: "not_known_yet", widget_group: "none", closest_widget_id: "none", reason: "no_match" };
const insert = (gate: string) => pool!.query(
  "INSERT INTO app.inbox_items (id, project_id, gate, detail, resume, run_kind, run_id, created_at, expires_at) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,'chat_capability',$6,now(),now() + interval '7 days')",
  [newInboxId(), `${PREFIX}p1`, gate, JSON.stringify(gate === "capability_request" ? CAPABILITY_DETAIL : {}), JSON.stringify({ kind: "none", actions: ["dismiss"] }), `r-${gate}`],
);

describe.skipIf(!pool)("app.inbox_items gate CHECK in Postgres (needs DATABASE_URL and the migrated schema)", () => {
  it("accepts capability_request", async () => { await expect(insert("capability_request")).resolves.toBeTruthy(); });
  it("still refuses an unknown gate", async () => { await expect(insert("nope")).rejects.toThrow(); });
});
