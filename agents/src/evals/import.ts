// H10: read agents/evals/results/*.json into the eval history (ADR #158 D4). The eval id is the file stem; each known eval id has a
// parser that turns its report into results. A file with no parser, a bad name or bad JSON is skipped and named, never printed.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { EVAL_ID_RE, recordEvalResult, type EvalResultInput, type EvalResultStore } from "./history";
import { parseStepQReport, STEP_Q_EVAL_ID } from "./step-q-seed";

export type ResultFile = { name: string; text: string };
type Parser = (json: unknown, evalId: string) => { results: EvalResultInput[]; skipped: string[] };

/** One parser per eval id. Add one here when an eval writes a new results file. */
export const PARSERS: Record<string, Parser> = {
  [STEP_Q_EVAL_ID]: (json, evalId) => parseStepQReport(json, { evalId }),
};

export type SkipReason = "bad name" | "no parser" | "invalid";
export type ImportSummary = { files: number; created: number; updated: number; skippedFiles: { name: string; reason: SkipReason }[]; skippedMetrics: string[] };

/** The `.json` files of a results dir, sorted by name. */
export async function readResultFiles(dir: string): Promise<ResultFile[]> {
  const names = (await readdir(dir)).filter((n) => n.endsWith(".json")).sort();
  return Promise.all(names.map(async (name) => ({ name, text: await readFile(join(dir, name), "utf8") })));
}

/** Upserts every parsed result. Idempotent on (eval_id, metric, at). A store error is thrown, not skipped. */
export async function importEvalResults(store: EvalResultStore, files: readonly ResultFile[]): Promise<ImportSummary> {
  const s: ImportSummary = { files: files.length, created: 0, updated: 0, skippedFiles: [], skippedMetrics: [] };
  for (const f of files) {
    const evalId = f.name.replace(/\.json$/, "");
    if (!EVAL_ID_RE.test(evalId)) { s.skippedFiles.push({ name: f.name, reason: "bad name" }); continue; }
    const parse = PARSERS[evalId];
    if (!parse) { s.skippedFiles.push({ name: f.name, reason: "no parser" }); continue; }
    let parsed: ReturnType<Parser>;
    try {
      parsed = parse(JSON.parse(f.text), evalId);
    } catch {
      s.skippedFiles.push({ name: f.name, reason: "invalid" });
      continue;
    }
    for (const r of parsed.results) {
      if ((await recordEvalResult(store, r)).created) s.created++;
      else s.updated++;
    }
    s.skippedMetrics.push(...parsed.skipped.map((m) => `${evalId}:${m}`));
  }
  return s;
}
