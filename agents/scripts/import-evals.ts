// Import agents/evals/results/*.json into app.eval_results (H10, ADR #158 D4). Run by hand, after migration 0037:
//   DATABASE_URL=... npm run eval:import
// Idempotent on (eval_id, metric, at): a second run updates the same rows. No model, no eval and no network beyond the database.
// Prints counts and file names only, never file content. The CI gate stays file-based and does not call this.
import { fileURLToPath, pathToFileURL } from "node:url";
import pg from "pg";
import { pgEvalResultStore, type EvalResultStore } from "../src/evals/history";
import { importEvalResults, readResultFiles } from "../src/evals/import";

const USAGE = "usage: eval:import (no arguments; needs DATABASE_URL; reads evals/results/*.json)";
const SAFE_NAME = /^[A-Za-z0-9._-]{1,80}$/;

export type Deps = {
  openStore: (databaseUrl: string) => { store: EvalResultStore; close: () => Promise<void> };
  resultsDir: string;
  out: (s: string) => void;
  err: (s: string) => void;
};

export async function main(argv: string[], env: Record<string, string | undefined>, deps: Deps): Promise<number> {
  if (argv.length) {
    deps.err(USAGE);
    return 2;
  }
  const url = env.DATABASE_URL?.trim();
  if (!url) {
    deps.err("import-evals: DATABASE_URL is not set; nothing to import into");
    return 2;
  }
  const db = deps.openStore(url);
  try {
    const s = await importEvalResults(db.store, await readResultFiles(deps.resultsDir));
    for (const f of s.skippedFiles) deps.out(`import-evals: skipped ${SAFE_NAME.test(f.name) ? f.name : "a file"} (${f.reason})`);
    deps.out(`import-evals: ${s.files} files, ${s.created} new, ${s.updated} updated, ${s.skippedMetrics.length} metrics skipped${s.skippedMetrics.length ? ` (${s.skippedMetrics.join(", ")})` : ""}`);
    return 0;
  } catch {
    deps.err("import-evals: failed (could not read the results or write the store)");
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
