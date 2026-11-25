// Founder chat step 3: the capability-miss contract on a real Postgres. Needs DATABASE_URL and the migrated schema (npm run db:migrate,
// through 0049; app.projects from 0013); without it, it is skipped. Every row it writes uses a pgtest-capmiss- project id and a day in 2001.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPgCapabilityMissStore } from "../src/capability/store-pg";
import { runMissStoreContract } from "./capability-misses-contract";

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const PREFIX = "pgtest-capmiss-";
const clear = async () => {
  await pool!.query("DELETE FROM app.capability_misses WHERE project_id LIKE $1 OR day < '2002-01-01'", [`${PREFIX}%`]);
  await pool!.query("DELETE FROM app.projects WHERE id LIKE $1", [`${PREFIX}%`]);
};
const own = async (projectId: string, owner: string) => {
  await pool!.query("INSERT INTO app.projects (id, owner_user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [projectId, `${PREFIX}${owner}`]);
};

if (pool) { beforeAll(clear); afterAll(async () => { await clear(); await pool.end(); }); }

// Owner ids get the prefix in the table, so the rule handed to `withInternal` sees them without it. Every project here starts with
// pgtest-, which the Q2 default calls internal, so the stores take `${PREFIX}pgtest-` instead: the contract's `project("pgtest-...")`.
const internalProjectPrefix = `${PREFIX}pgtest-`;
runMissStoreContract("postgres", () => pool && {
  store: createPgCapabilityMissStore(pool, { internalProjectPrefix }), project: (tag) => `${PREFIX}${tag}`, own, reset: clear,
  withInternal: (rule) => createPgCapabilityMissStore(pool, { internalProjectPrefix, isInternalOwner: (o) => rule(o.startsWith(PREFIX) ? o.slice(PREFIX.length) : o) }),
});

describe.skipIf(!pool)("app.capability_misses in Postgres (needs DATABASE_URL and the migrated schema)", () => {
  it("has only ids, enums, a day and a count: no json and no free-text column", async () => {
    const r = await pool!.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'app' AND table_name = 'capability_misses' ORDER BY ordinal_position");
    expect(r.rows.map((x) => [x.column_name, x.data_type])).toEqual([
      ["project_id", "text"], ["day", "date"], ["widget_group", "text"], ["closest_widget_id", "text"], ["reason", "text"], ["n", "integer"],
    ]);
  });

  it("refuses a value outside the CHECK lists even when written past the store", async () => {
    const bad = (g: string, w: string, r: string) => pool!.query("INSERT INTO app.capability_misses (project_id, day, widget_group, closest_widget_id, reason) VALUES ($1,'2001-03-01',$2,$3,$4)", [`${PREFIX}raw`, g, w, r]);
    await expect(bad("other", "citations", "no_match")).rejects.toThrow();
    await expect(bad("cited", "Free text here", "no_match")).rejects.toThrow();
    await expect(bad("cited", "citations", "other")).rejects.toThrow();
  });
});
