// Pull the last 28 days from Bing Webmaster Tools into Postgres.
//   BING_WEBMASTER_KEY=... DATABASE_URL=... npm run bing:pull -- --project <project id> [--site https://wisentry.us/] [--days 28]
// Prints counts only: never the key, a query or a URL's content. Run it only when you mean to call Bing.
import { parseArgs } from "node:util";
import pg from "pg";
import { fetchTransport, loadBingConfig } from "../src/seo/bing/auth";
import { pullBing } from "../src/seo/bing/pull";
import { pgBingStore } from "../src/seo/bing/store-pg";

const { values } = parseArgs({ options: { project: { type: "string" }, site: { type: "string", default: "https://wisentry.us/" }, days: { type: "string", default: "28" } } });
const days = Number(values.days);
if (!values.project || !Number.isInteger(days) || days < 1 || days > 180) {
  console.error("usage: bing:pull --project <project id> [--site <site url>] [--days 1..180]");
  process.exit(2);
}
const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(2);
}

const config = loadBingConfig(process.env);
if (!config.configured) {
  console.log(`bing-pull: not configured (${config.reason})`);
  process.exit(0);
}

const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  const out = await pullBing({ config, transport: fetchTransport, store: pgBingStore(pool), projectId: values.project, siteUrl: values.site as string, days });
  console.log(`bing-pull: ${JSON.stringify(out)}`);
  if (out.status === "error") process.exitCode = 1;
} finally {
  await pool.end();
}
