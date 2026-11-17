// Run our own technical crawl of one site and save it to Postgres.
//   DATABASE_URL=... npm run crawl:run -- --project <project id> --site https://wisentry.us/ [--cap 50] [--throttle-ms 500]
// Makes real requests to the named site (robots.txt honoured, one robots.txt read per crawl). No model, no spend.
// Prints counts only: never a page's content. Run it only when you mean to crawl.
import pg from "pg";
import { dnsLookup, nodeTransport, USER_AGENT } from "../src/brief/transport";
import { parseCrawlArgs, runCrawl } from "../src/seo/run";
import { pgCrawlStore } from "../src/seo/store-pg";

const args = parseCrawlArgs(process.argv.slice(2));
if (!args) {
  console.error("usage: crawl:run --project <project id> --site <https url> [--cap 1..max] [--throttle-ms 0..10000]");
  process.exit(2);
}
const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(2);
}

const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  const out = await runCrawl({ ...args, store: pgCrawlStore(pool), deps: { lookup: dnsLookup, transport: nodeTransport, userAgent: USER_AGENT } });
  console.log(`crawl-run: ${JSON.stringify(out)}`);
} catch (e) {
  console.error(`crawl-run: failed (${e instanceof Error ? e.name : "error"})`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
