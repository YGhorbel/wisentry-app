// Check the watched competitor pages of one project once (each page at most once a day).
//   DATABASE_URL=... npm run page-watch:run -- --project <project id>
// Makes real requests to the watched pages (robots.txt honoured). No model, no spend. Prints counts only: never page text or addresses.
import pg from "pg";
import { createPageWatchDeps } from "../src/pagewatch/real";
import { runPageWatch } from "../src/pagewatch/run";

const i = process.argv.indexOf("--project");
const project = i >= 0 ? process.argv[i + 1]?.trim() : undefined;
if (!project || project.length > 200) {
  console.error("usage: page-watch:run --project <project id>");
  process.exit(2);
}
const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(2);
}
const pool = new pg.Pool({ connectionString: url, max: 2 });
try {
  const out = await runPageWatch(createPageWatchDeps(pool), project);
  console.log(`page-watch-run: ${JSON.stringify(out.counts)}`);
} catch (e) {
  console.error(`page-watch-run: failed (${e instanceof Error ? e.name : "error"})`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
