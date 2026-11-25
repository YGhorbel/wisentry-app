// Founder chat step 2: the capability_request inbox contract on a real Postgres. Needs DATABASE_URL and the migrated schema
// (npm run db:migrate, through 0052; app.projects from 0013); without it, it is skipped. Every row uses a pgtest-inbcap- id and a 2001 time.
import pg from "pg";
import { afterAll, beforeAll } from "vitest";
import { pgInboxStore } from "../src/inbox/store";
import { runInboxCapabilityContract } from "./inbox-capability-contract";

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const PREFIX = "pgtest-inbcap-";
const clear = async () => {
  await pool!.query("DELETE FROM app.inbox_items WHERE project_id LIKE $1", [`${PREFIX}%`]);
  await pool!.query("DELETE FROM app.projects WHERE id LIKE $1", [`${PREFIX}%`]);
};
const own = async (projectId: string, owner: string) => {
  await pool!.query("INSERT INTO app.projects (id, owner_user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [projectId, `${PREFIX}${owner}`]);
};

if (pool) { beforeAll(clear); afterAll(async () => { await clear(); await pool.end(); }); }

// Owner ids get the prefix in the table, so the rule handed to `withInternal` sees them without it.
runInboxCapabilityContract("postgres", () => pool && {
  store: pgInboxStore(pool), project: (tag) => `${PREFIX}${tag}`, own, reset: clear,
  withInternal: (rule) => pgInboxStore(pool, { isInternalOwner: (o) => rule(o.startsWith(PREFIX) ? o.slice(PREFIX.length) : o) }),
});
