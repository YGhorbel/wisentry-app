// Pull the last 7 completed days of AI assistant referrals from GA4 into Postgres.
//   GA4_KEY_FILE=/path/to/key.json GA4_PROPERTY_ID=123456 DATABASE_URL=... npm run ga4:pull -- --project <project id>
// Prints counts only: never the key, a token or a response body. Run it only when you mean to call Google.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import pg from "pg";
import { pgLeases } from "../src/lease";
import { fetchTransport } from "../src/seo/gsc/auth";
import { loadGa4Config } from "../src/traffic/ga4/config";
import { runGa4Pull } from "../src/traffic/ga4/run";
import { pgGa4Store } from "../src/traffic/ga4/store-pg";

const { values } = parseArgs({ options: { project: { type: "string" } } });
if (!values.project) {
  console.error("usage: ga4:pull --project <project id>");
  process.exit(2);
}
const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(2);
}
const readFile = (p: string) => readFileSync(p, "utf8");
const config = loadGa4Config(process.env, readFile);
if (!config.configured) {
  console.log(`ga4-pull: not configured (${config.reason})`);
  process.exit(0);
}

const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  const out = await runGa4Pull({ env: process.env, readFile, transport: fetchTransport, store: pgGa4Store(pool), leases: pgLeases(pool) }, { projectId: values.project });
  // Row contents are paths and counts; print only the totals.
  console.log(`ga4-pull: ${JSON.stringify(out.status === "ok" ? { ...out, rows: out.rows.length } : out)}`);
  if (out.status === "error") process.exitCode = 1;
} finally {
  await pool.end();
}
