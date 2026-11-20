// Ingest a server log into the daily AI crawler counts.
//   DATABASE_URL=... npm run logs:ingest -- --project <id> --file <path> [--format auto|common|combined|cloudfront] [--ranges bot=file.json ...]
// Vendor IP ranges come only from local JSON files; nothing is fetched. Prints counts only: never an IP, a log line or a path.
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import pg from "pg";
import { ingestLog } from "../src/traffic/logs/ingest";
import { parseVendorRanges } from "../src/traffic/logs/ranges";
import type { CrawlerStore } from "../src/traffic/logs/store";
import { pgCrawlerStore } from "../src/traffic/logs/store-pg";

const USAGE = "usage: logs:ingest --project <id> --file <path> [--format auto|common|combined|cloudfront] [--ranges bot=file.json ...]";
const FORMATS = ["auto", "common", "combined", "cloudfront"] as const;
type Format = (typeof FORMATS)[number];

export type Deps = {
  openStore: (databaseUrl: string) => { store: CrawlerStore; close: () => Promise<void> };
  out: (s: string) => void;
  err: (s: string) => void;
};

type Args = { project: string; file: string; format: Format; ranges: { bot: string; file: string }[] };

function parse(argv: string[]): Args | null {
  let v;
  try {
    v = parseArgs({ args: argv, options: { project: { type: "string" }, file: { type: "string" }, format: { type: "string" }, ranges: { type: "string", multiple: true } }, allowPositionals: false }).values;
  } catch {
    return null;
  }
  const format = v.format ?? "auto";
  if (!v.project || !v.file || !(FORMATS as readonly string[]).includes(format)) return null;
  const ranges: Args["ranges"] = [];
  for (const r of v.ranges ?? []) {
    const i = r.indexOf("=");
    if (i < 1 || i === r.length - 1) return null;
    ranges.push({ bot: r.slice(0, i), file: r.slice(i + 1) });
  }
  return { project: v.project, file: v.file, format: format as Format, ranges };
}

/** Returns the exit code: 0 done, 1 failed, 2 bad args or no database. */
export async function main(argv: string[], env: Record<string, string | undefined>, deps: Deps): Promise<number> {
  const args = parse(argv);
  if (!args) {
    deps.err(USAGE);
    return 2;
  }
  const url = env.DATABASE_URL?.trim();
  if (!url) {
    deps.err("DATABASE_URL is required");
    return 2;
  }
  const db = deps.openStore(url);
  try {
    const ranges: Record<string, string[]> = {};
    for (const r of args.ranges) ranges[r.bot] = [...(ranges[r.bot] ?? []), ...parseVendorRanges(JSON.parse(await readFile(r.file, "utf8")))];
    const res = await ingestLog(db.store, args.project, createReadStream(args.file), { format: args.format, ranges });
    deps.out(`logs-ingest: ${JSON.stringify({ stats: res.stats, days: res.days.length, rowsWritten: res.rowsWritten })}`);
    return 0;
  } catch {
    deps.err("logs-ingest: failed (could not read the log or a ranges file, or the input was invalid)");
    return 1;
  } finally {
    await db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), process.env, {
    openStore: (connectionString) => {
      const pool = new pg.Pool({ connectionString, max: 1 });
      return { store: pgCrawlerStore(pool), close: () => pool.end() };
    },
    out: (s) => console.log(s),
    err: (s) => console.error(s),
  });
}
