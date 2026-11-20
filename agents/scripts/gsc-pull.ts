// Pull the last 28 days from Google Search Console into Postgres.
//   GSC_KEY_FILE=/path/to/key.json DATABASE_URL=... npm run gsc:pull -- --project <project id> [--site sc-domain:wisentry.us] [--inspect <url>]... [--no-refresh]
// After an ok pull it also matches the queries to the project's prompts (A6; A13 candidates only when PROMPT_CANDIDATES_AUTO is 1 or true). --no-refresh skips that.
// Prints counts only: never the key, a token, a query or a URL's content. Run it only when you mean to call Google.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import pg from "pg";
import { DEFAULT_GSC_SITE, fetchTransport, loadGscConfig } from "../src/seo/gsc/auth";
import { runGscPull } from "../src/seo/gsc/run";
import { pgLeases } from "../src/lease";
import { pgGscStore } from "../src/seo/gsc/store-pg";
import { pgMatchStore } from "../src/seo/match-store-pg";
import { promptCandidatesAuto, refreshPromptResearch } from "../src/seo/prompt-refresh";
import { pgVisStore } from "../src/visibility/store-pg";

const { values } = parseArgs({
  options: { project: { type: "string" }, site: { type: "string", default: DEFAULT_GSC_SITE }, inspect: { type: "string", multiple: true }, days: { type: "string", default: "28" }, "no-refresh": { type: "boolean", default: false } },
});
const days = Number(values.days);
if (!values.project || !Number.isInteger(days) || days < 1 || days > 480) {
  console.error("usage: gsc:pull --project <project id> [--site <property>] [--days 1..480] [--inspect <url>]... [--no-refresh]");
  process.exit(2);
}
const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(2);
}

const config = loadGscConfig(process.env, (p) => readFileSync(p, "utf8"));
if (!config.configured) {
  console.log(`gsc-pull: not configured (${config.reason})`);
  process.exit(0);
}

const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  const gsc = pgGscStore(pool);
  const out = await runGscPull({ config, transport: fetchTransport, store: gsc, leases: pgLeases(pool) }, { projectId: values.project, siteUrl: values.site as string, days, inspectUrls: values.inspect });
  console.log(`gsc-pull: ${JSON.stringify(out)}`);
  if (out.status === "error") process.exitCode = 1;
  if (out.status === "ok" && !values["no-refresh"]) {
    const refresh = await refreshPromptResearch({ gsc, vis: pgVisStore(pool), matches: pgMatchStore(pool), candidatesAuto: promptCandidatesAuto(process.env) }, { projectId: values.project, days });
    console.log(`gsc-pull refresh: ${JSON.stringify(refresh)}`);
  }
} finally {
  await pool.end();
}
