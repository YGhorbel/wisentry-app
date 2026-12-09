// Print the eval history trend (H10, ADR #158 D4): per series (eval id, metric, run env, pack, free or Bedrock) the latest run, its bar, the previous run
// and the flags `bar_miss` and `drop`. It only prints and never writes:
//   [DATABASE_URL=...] npm run eval:trend -- [--eval <id>] [--metric <area.name>] [--env ci_fixture|live] [--tolerance <n>]
// With DATABASE_URL it reads app.eval_results (fill it with `npm run eval:import`). Without it, it reads evals/results/*.json into
// memory, so nothing is saved. No model, no eval and no network. Prints ids, metric names, numbers, flags and a short fingerprint only.
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import pg from "pg";
import { EVAL_ID_RE, METRIC_RE, RUN_ENVS, memoryEvalResultStore, pgEvalResultStore, trend, type EvalResultStore, type ListOptions, type MetricTrend, type RunEnv } from "../src/evals/history";
import { importEvalResults, readResultFiles } from "../src/evals/import";
import { FREE_EVAL_LABEL } from "../src/evals/free-label";

const USAGE = "usage: eval:trend [--eval <id>] [--metric <area.name>] [--env ci_fixture|live] [--tolerance <n>=0]";

export type Deps = {
  openStore: (databaseUrl: string) => { store: EvalResultStore; close: () => Promise<void> };
  resultsDir: string;
  out: (s: string) => void;
  err: (s: string) => void;
};

type Args = { filter: ListOptions; tolerance: number };

function parse(argv: string[]): Args | null {
  let v;
  try {
    v = parseArgs({
      args: argv,
      options: { eval: { type: "string" }, metric: { type: "string" }, env: { type: "string" }, tolerance: { type: "string" } },
      allowPositionals: false,
    }).values;
  } catch {
    return null;
  }
  if (v.eval !== undefined && !EVAL_ID_RE.test(v.eval)) return null;
  if (v.metric !== undefined && !(v.metric.length <= 80 && METRIC_RE.test(v.metric))) return null;
  if (v.env !== undefined && !(RUN_ENVS as readonly string[]).includes(v.env)) return null;
  const tolerance = v.tolerance === undefined ? 0 : Number(v.tolerance);
  if (!Number.isFinite(tolerance) || tolerance < 0 || (v.tolerance !== undefined && v.tolerance.trim() === "")) return null;
  const filter: ListOptions = {
    ...(v.eval !== undefined ? { evalId: v.eval } : {}),
    ...(v.metric !== undefined ? { metric: v.metric } : {}),
    ...(v.env !== undefined ? { runEnv: v.env as RunEnv } : {}),
  };
  return { filter, tolerance };
}

const num = (v: number) => String(Number(v.toFixed(4)));
const signed = (v: number) => (v > 0 ? `+${num(v)}` : num(v));

function barText(p: MetricTrend["latest"]): string {
  if (p.barMin !== null && p.barMax !== null) return `bar ${num(p.barMin)}..${num(p.barMax)}`;
  if (p.barMin !== null) return `bar >= ${num(p.barMin)}`;
  if (p.barMax !== null) return `bar <= ${num(p.barMax)}`;
  return "bar none";
}

/** Free series (#205) print FREE_EVAL_LABEL after the date; a free series without it throws rather than print bare numbers. */
export function formatTrend(t: MetricTrend): string {
  const p = t.latest;
  if (t.freeModel !== (t.label === FREE_EVAL_LABEL) || t.points.some((x) => x.label !== t.label)) throw new Error("eval-trend: free-model label missing (#205)");
  const tag = t.label === null ? "" : `  [${t.label}]`;
  const prev = p.previous === null ? "prev -" : `prev ${num(p.previous)}`;
  const delta = p.delta === null ? "delta -" : `delta ${signed(p.delta)}`;
  const flags = p.flags.length ? p.flags.join(",") : "ok";
  const fp = p.promptFingerprint === null ? "fp -" : `fp ${p.promptFingerprint.slice(0, 12)}`;
  return `  ${p.at.toISOString().slice(0, 10)}${tag}  ${t.evalId}  ${t.runEnv}  ${t.packRef}  ${t.metric}  ${num(p.value)}  ${barText(p)}  ${prev}  ${delta}  ${flags}  ${fp}  runs ${t.points.length}`;
}

export async function main(argv: string[], env: Record<string, string | undefined>, deps: Deps): Promise<number> {
  const args = parse(argv);
  if (!args) {
    deps.err(USAGE);
    return 2;
  }
  const url = env.DATABASE_URL?.trim();
  const db = url ? deps.openStore(url) : { store: memoryEvalResultStore(), close: async () => {} };
  try {
    if (!url) {
      deps.out("eval-trend: no DATABASE_URL: reading evals/results into memory, nothing is saved");
      await importEvalResults(db.store, await readResultFiles(deps.resultsDir));
    }
    const trends = trend(await db.store.list(args.filter), { tolerance: args.tolerance });
    if (!trends.length) {
      deps.out("eval-trend: no results");
      return 0;
    }
    for (const t of trends) deps.out(formatTrend(t));
    deps.out(`eval-trend: ${trends.length} series, ${trends.filter((t) => t.latest.flags.length).length} flagged`);
    return 0;
  } catch {
    deps.err("eval-trend: failed (could not read the results or the store)");
    return 1;
  } finally {
    await db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), process.env, {
    openStore: (connectionString) => {
      const pool = new pg.Pool({ connectionString, max: 1 });
      return { store: pgEvalResultStore(pool), close: () => pool.end() };
    },
    resultsDir: fileURLToPath(new URL("../evals/results", import.meta.url)),
    out: (s) => console.log(s),
    err: (s) => console.error(s),
  });
}
