// The only place Mastra tables are created. Run: npm run db:migrate (DATABASE_URL required).
import { readdirSync, readFileSync } from "node:fs";
import pg from "pg";
import { createStorage } from "../src/mastra/storage";

const url = process.env.DATABASE_URL?.trim();
if (!url) throw new Error("DATABASE_URL is required");

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query("CREATE EXTENSION IF NOT EXISTS vector");
  await client.query("CREATE SCHEMA IF NOT EXISTS mastra");
  await client.query("CREATE SCHEMA IF NOT EXISTS mastra_obs");
  // One runner at a time; each file runs once, in a transaction, recorded in a ledger.
  await client.query("SELECT pg_advisory_lock(727001)");
  await client.query("CREATE SCHEMA IF NOT EXISTS app");
  await client.query("CREATE TABLE IF NOT EXISTS app.schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  const dir = new URL("../migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
    const done = await client.query("SELECT 1 FROM app.schema_migrations WHERE name = $1", [f]);
    if (done.rowCount) continue;
    await client.query("BEGIN");
    try {
      await client.query(readFileSync(new URL(f, dir), "utf8"));
      await client.query("INSERT INTO app.schema_migrations (name) VALUES ($1)", [f]);
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    }
    console.log(`migrate: applied ${f}`);
  }
} finally {
  await client.end();
}

const storage = createStorage(url, { disableInit: false });
await storage.init();
await storage.close();
console.log("migrate: done");
