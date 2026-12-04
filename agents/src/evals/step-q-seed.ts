// H10: the step-q report JSON (evals/results/step-q-report.json) holds its counts in a prose note. Fixed patterns read the counts
// into eval results; the note itself is never kept. Bars are the ones written before the runs, in 04-build-order.md items 101 and 121,
// as bar_min (higher is better) or bar_max (lower is better). The run was live on Bedrock, so run_env is `live`. No git sha is recorded.
import { z } from "zod";
import { PACK_REF_RE } from "../registry/classes";
import { EVAL_BACKFILL_PACK_REF, EVAL_ID_RE, FINGERPRINT_RE, MODEL_ID_RE, type EvalResultInput } from "./history";

const ReportSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  fingerprint: z.string().regex(FINGERPRINT_RE),
  note: z.string().max(5000),
  /** The class pack the runs used (C6 of ADR #179). Reports written before C6 name none: they were b2c v1 runs. */
  packRef: z.string().regex(PACK_REF_RE).default(EVAL_BACKFILL_PACK_REF),
});

type Count = { metric: string; barMin: number | null; barMax: number | null; re: RegExp; read: (m: RegExpExecArray) => number | null };
const rate = (num: string | undefined, den: string | undefined) => (Number(den) > 0 ? Number(num) / Number(den) : null);

/** Order is the order of the output. Each bar cites where it was set. */
const COUNTS: Count[] = [
  // item 101: 100% of shipped sentences re-pass the check
  { metric: "report.sentencesRepassRate", barMin: 1, barMax: null, re: /shipped sentences re-pass (\d+) of (\d+)/, read: (m) => rate(m[1], m[2]) },
  // item 121: at least 300 sentences
  { metric: "report.sentencesJudged", barMin: 300, barMax: null, re: /independent judge unsupported \d+ of (\d+)/, read: (m) => Number(m[1]) },
  // items 101 and 121: unsupported point at most 5%
  { metric: "report.sentenceUnsupportedRate", barMin: null, barMax: 0.05, re: /independent judge unsupported (\d+) of (\d+)/, read: (m) => rate(m[1], m[2]) },
  // item 121: bases unsupported at most 5% over at least 70
  { metric: "experiments.basesUnsupportedRate", barMin: null, barMax: 0.05, re: /experiment bases unsupported (\d+) of (\d+)/, read: (m) => rate(m[1], m[2]) },
  { metric: "experiments.basesJudged", barMin: 70, barMax: null, re: /experiment bases unsupported \d+ of (\d+)/, read: (m) => Number(m[1]) },
  // item 121: three experiments in at least 70% of non-forced reports
  { metric: "experiments.threeExperimentsRate", barMin: 0.7, barMax: null, re: /three experiments in (\d+) of (\d+) non-forced reports/, read: (m) => rate(m[1], m[2]) },
  // item 101: the report stays done, even when a section is forced to fail
  { metric: "report.doneRate", barMin: 1, barMax: null, re: /(\d+) of (\d+) reports done/, read: (m) => rate(m[1], m[2]) },
  // item 101: upper-bound cost per report at most $0.25
  { metric: "report.costPerReportUsd", barMin: null, barMax: 0.25, re: /cost per report at most (\d+(?:\.\d+)?) USD/, read: (m) => Number(m[1]) },
];

/** The note names each model once per role; only the ids are kept, in this order, without roles. */
const MODEL_PATTERNS: RegExp[] = [/\bwriter (\S+)/, /\bVerifier and sentence judge (\S+)/i, /\bread-through (\S+)/, /\beval judge (\S+)/];

function modelIds(note: string): string[] {
  const out: string[] = [];
  for (const re of MODEL_PATTERNS) {
    const id = re.exec(note)?.[1]?.replace(/[.,;:]+$/, "");
    if (id && MODEL_ID_RE.test(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

export const STEP_Q_EVAL_ID = "step-q-report";

/** Throws when the report is not the expected shape. `skipped` names each metric whose phrase was not found. */
export function parseStepQReport(json: unknown, opts: { evalId?: string } = {}): { results: EvalResultInput[]; skipped: string[] } {
  const evalId = z.string().regex(EVAL_ID_RE).parse(opts.evalId ?? STEP_Q_EVAL_ID);
  const r = ReportSchema.parse(json);
  const at = new Date(`${r.date}T00:00:00.000Z`);
  if (Number.isNaN(at.getTime())) throw new Error("step-q report: invalid date");
  const ids = modelIds(r.note);
  const results: EvalResultInput[] = [];
  const skipped: string[] = [];
  for (const c of COUNTS) {
    const m = c.re.exec(r.note);
    const value = m ? c.read(m) : null;
    if (value === null || !Number.isFinite(value)) { skipped.push(c.metric); continue; }
    results.push({
      evalId, metric: c.metric, value, barMin: c.barMin, barMax: c.barMax, promptFingerprint: r.fingerprint, modelIds: [...ids], gitSha: null, runEnv: "live", packRef: r.packRef, at,
    });
  }
  return { results, skipped };
}
