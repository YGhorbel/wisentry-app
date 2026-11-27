// H9 (ADR #158 D4): the run latency summary for internal ops.
//   DATABASE_URL=... npx tsx scripts/obs-report.ts [--days 7] [--limit 20] [--project <id>]
// Per kind over the window: p50 and p95 time, failures and cost (app.run_costs). Per run (newest first): step count, total time, slowest step
// and error codes (app.run_steps). Prints names, numbers and codes only: never message text, prompts, emails, a project id or the error.
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import pg from "pg";
import { z } from "zod";
import { RUN_STATUSES } from "../src/harness/store";
import { buildReport, DEFAULT_DAYS, formatReport, type ObsReader, type ObsRows } from "../src/obs/summary";

const USAGE = "usage: obs-report [--days 1-30] [--limit 1-200] [--project <id>]";
const DAY_MS = 86_400_000;
/** run_steps is kept 30 days (RUN_STEPS_RETENTION_DAYS), so a longer window would only show runs without steps. */
const MAX_DAYS = 30;
/** A cap on each query; the window and the 30-day run_steps retention keep real counts far below it. */
const MAX_ROWS = 50_000;

const Args = z.object({
  days: z.coerce.number().int().min(1).max(MAX_DAYS).default(DEFAULT_DAYS),
  limit: z.coerce.number().int().min(1).max(200).default(20),
  project: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/).optional(),
}).strict();
type Args = z.infer<typeof Args>;

function parse(argv: string[]): Args | null {
  try {
    const v = parseArgs({ args: argv, options: { days: { type: "string" }, limit: { type: "string" }, project: { type: "string" } }, allowPositionals: false }).values;
    const a = Args.safeParse(v);
    return a.success ? a.data : null;
  } catch {
    return null;
  }
}

/** The one pg method the reader uses, so tests pass a fake pool. */
export type Queryable = { query(sql: string, params: unknown[]): Promise<{ rows: unknown[] }> };

const RunRow = z.object({ run_id: z.string(), run_kind: z.string(), status: z.enum(RUN_STATUSES), started_at: z.date() });
const StepRow = z.object({
  run_id: z.string(), step_id: z.string(), attempt: z.coerce.number().int(), status: z.string(),
  started_at: z.date().nullable(), ended_at: z.date().nullable(), error_code: z.string().nullable(),
});
const CostRow = z.object({ run_id: z.string(), usd: z.coerce.number() });

// Named columns only: never SELECT *, so no column a later migration adds can reach the summary.
const WINDOW = "r.started_at >= $1 AND ($2::text IS NULL OR r.project_id = $2)";
const RUNS_SQL = `SELECT r.run_id, r.run_kind, r.status, r.started_at FROM app.runs r WHERE ${WINDOW} ORDER BY r.started_at DESC, r.run_id LIMIT $3`;
const STEPS_SQL = `SELECT s.run_id, s.step_id, s.attempt, s.status, s.started_at, s.ended_at, s.error_code
  FROM app.run_steps s JOIN app.runs r ON r.run_id = s.run_id AND r.project_id = s.project_id WHERE ${WINDOW} LIMIT $3`;
const COSTS_SQL = `SELECT c.run_id, c.usd FROM app.run_costs c JOIN app.runs r ON r.run_id = c.run_id AND r.project_id = c.project_id WHERE ${WINDOW} LIMIT $3`;

/** The reader on app.runs, app.run_steps and the app.run_costs view (0035), across projects unless one is given. Read only. */
export function pgObsReader(pool: Queryable): ObsReader {
  return {
    async read({ since, projectId }) {
      const params = [since, projectId ?? null, MAX_ROWS];
      const [runs, steps, costs] = await Promise.all([RUNS_SQL, STEPS_SQL, COSTS_SQL].map((sql) => pool.query(sql, params)));
      return {
        runs: runs!.rows.map((x) => { const r = RunRow.parse(x); return { runId: r.run_id, runKind: r.run_kind, status: r.status, startedAt: r.started_at }; }),
        steps: steps!.rows.map((x) => {
          const s = StepRow.parse(x);
          return {
            runId: s.run_id, stepId: s.step_id, attempt: s.attempt, status: s.status,
            ...(s.started_at ? { startedAt: s.started_at } : {}), ...(s.ended_at ? { endedAt: s.ended_at } : {}), ...(s.error_code ? { errorCode: s.error_code } : {}),
          };
        }),
        costs: costs!.rows.map((x) => { const c = CostRow.parse(x); return { runId: c.run_id, usd: c.usd }; }),
      } satisfies ObsRows;
    },
  };
}

export type Deps = {
  openReader: (databaseUrl: string) => { reader: ObsReader; close: () => Promise<void> };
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
  const now = (deps.now ?? (() => new Date()))();
  const db = deps.openReader(url);
  try {
    const rows = await db.reader.read({ since: new Date(now.getTime() - args.days * DAY_MS), ...(args.project ? { projectId: args.project } : {}) });
    for (const line of formatReport(buildReport(rows, { now, days: args.days, limit: args.limit }))) deps.out(line);
    return 0;
  } catch {
    deps.err("obs-report: failed (could not read the run tables, or a row was not in the expected shape)");
    return 1;
  } finally {
    await db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), process.env, {
    openReader: (connectionString) => {
      const pool = new pg.Pool({ connectionString, max: 1 });
      return { reader: pgObsReader(pool), close: () => pool.end() };
    },
    out: (s) => console.log(s),
    err: (s) => console.error(s),
  });
}
