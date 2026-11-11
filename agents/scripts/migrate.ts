// The only place Mastra tables are created. Run: npm run db:migrate (DATABASE_URL required).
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
} finally {
  await client.end();
}

const storage = createStorage(url, { disableInit: false });
await storage.init();
await storage.close();
console.log("migrate: done");
