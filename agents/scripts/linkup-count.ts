// H34a: the Linkup paid-call count for the pre-launch terms review.
//   DATABASE_URL=... npx tsx scripts/linkup-count.ts [--days 7]
// Reads app.spend_events (0012): one 'paid' event per Linkup HTTP call (search, fetch, pro retry) that a wired spend store charged,
// in the Listener, enrichment and report gap-fill runs. Visibility engine calls use run_kind 'visibility' and are left out.
// Limits: no vendor or op column (search and fetch are not split), and eval scripts that skip the spend store are not counted.
// Read only. Prints run kinds and numbers only: never a project id, a query or the error.
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import pg from "pg";
import { z } from "zod";

const USAGE = "usage: linkup-count [--days 1-31]";
const DAY_MS = 86_400_000;

/** The run kinds whose paid calls are Linkup only: listener/run.ts, enrich/company.ts, report/real.ts (gap-fill). */
export const LINKUP_RUN_KINDS = ["enrich", "listener", "report"] as const;

const Args = z.object({ days: z.coerce.number().int().min(1).max(31).default(7) }).strict();

function parse(argv: string[]): z.infer<typeof Args> | null {
  try {
    const v = parseArgs({ args: argv, options: { days: { type: "string" } }, allowPositionals: false }).values;
    const a = Args.safeParse(v);
    return a.success ? a.data : null;
  } catch {
    return null;
  }
}

/** The one pg method the reader uses, so tests pass a fake pool. */
export type Queryable = { query(sql: string, params: unknown[]): Promise<{ rows: unknown[] }> };

export type KindCount = { runKind: string; calls: number; usd: number };
export type LinkupReader = { read(since: Date): Promise<KindCount[]> };

const Row = z.object({ run_kind: z.string(), calls: z.coerce.number().int().min(0), usd: z.coerce.number().min(0) });
const SQL = `SELECT run_kind, count(1) AS calls, coalesce(sum(usd), 0) AS usd FROM app.spend_events
  WHERE kind = 'paid' AND run_kind = ANY($2) AND at >= $1 GROUP BY run_kind ORDER BY run_kind`;

export function pgLinkupReader(pool: Queryable): LinkupReader {
  return {
    async read(since) {
      const res = await pool.query(SQL, [since, [...LINKUP_RUN_KINDS]]);
      return res.rows.map((x) => { const r = Row.parse(x); return { runKind: r.run_kind, calls: r.calls, usd: r.usd }; });
    },
  };
}

export type Deps = {
  openReader: (databaseUrl: string) => { reader: LinkupReader; close: () => Promise<void> };
  out: (s: string) => void;
  err: (s: string) => void;
  now?: () => Date;
};

/** Returns the exit code: 0 printed, 1 the read failed, 2 bad args or no database. */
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
  const since = new Date((deps.now ?? (() => new Date()))().getTime() - args.days * DAY_MS);
  const db = deps.openReader(url);
  try {
    const rows = await db.reader.read(since);
    deps.out(`linkup paid calls, last ${args.days} days (since ${since.toISOString()})`);
    for (const r of rows) deps.out(`run_kind=${r.runKind} calls=${r.calls} usd=${r.usd.toFixed(6)}`);
    const calls = rows.reduce((n, r) => n + r.calls, 0);
    const usd = rows.reduce((n, r) => n + r.usd, 0);
    deps.out(`total calls=${calls} usd=${usd.toFixed(6)}`);
    return 0;
  } catch {
    deps.err("linkup-count: failed (could not read app.spend_events, or a row was not in the expected shape)");
    return 1;
  } finally {
    await db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), process.env, {
    openReader: (connectionString) => {
      const pool = new pg.Pool({ connectionString, max: 1 });
      return { reader: pgLinkupReader(pool), close: () => pool.end() };
    },
    out: (s) => console.log(s),
    err: (s) => console.error(s),
  });
}
