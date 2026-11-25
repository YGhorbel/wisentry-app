// H10 seed: the step-q report JSON (evals/results/step-q-report.json) holds its counts in a prose note. Fixed patterns read the counts
// into eval results; the note itself is never kept. Bars are the ones written before the runs, in 04-build-order.md items 101, 104 and 121.
import { z } from "zod";
import { LOCK_HASH_RE, MODEL_ID_RE, type EvalResultInput } from "./history";

const ReportSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  fingerprint: z.string().regex(LOCK_HASH_RE),
  note: z.string().max(5000),
});

type Count = { metric: string; better: "higher" | "lower"; bar: number | null; re: RegExp; read: (m: RegExpExecArray) => number | null };
const rate = (num: string | undefined, den: string | undefined) => (Number(den) > 0 ? Number(num) / Number(den) : null);

/** Order is the order of the output. Each bar cites where it was set. */
const COUNTS: Count[] = [
  // item 101: 100% of shipped sentences re-pass the check
  { metric: "report.sentencesRepassRate", better: "higher", bar: 1, re: /shipped sentences re-pass (\d+) of (\d+)/, read: (m) => rate(m[1], m[2]) },
  // item 121: at least 300 sentences
  { metric: "report.sentencesJudged", better: "higher", bar: 300, re: /independent judge unsupported \d+ of (\d+)/, read: (m) => Number(m[1]) },
  // items 101 and 121: unsupported point at most 5%
  { metric: "report.sentenceUnsupportedRate", better: "lower", bar: 0.05, re: /independent judge unsupported (\d+) of (\d+)/, read: (m) => rate(m[1], m[2]) },
  // item 121: bases unsupported at most 5% over at least 70
  { metric: "experiments.basesUnsupportedRate", better: "lower", bar: 0.05, re: /experiment bases unsupported (\d+) of (\d+)/, read: (m) => rate(m[1], m[2]) },
  { metric: "experiments.basesJudged", better: "higher", bar: 70, re: /experiment bases unsupported \d+ of (\d+)/, read: (m) => Number(m[1]) },
  // item 121: three experiments in at least 70% of non-forced reports
  { metric: "experiments.threeExperimentsRate", better: "higher", bar: 0.7, re: /three experiments in (\d+) of (\d+) non-forced reports/, read: (m) => rate(m[1], m[2]) },
  // item 101: the report stays done, even when a section is forced to fail
  { metric: "report.doneRate", better: "higher", bar: 1, re: /(\d+) of (\d+) reports done/, read: (m) => rate(m[1], m[2]) },
  // item 101: upper-bound cost per report at most $0.25
  { metric: "report.costPerReportUsd", better: "lower", bar: 0.25, re: /cost per report at most (\d+(?:\.\d+)?) USD/, read: (m) => Number(m[1]) },
];

const ROLES: { roles: string[]; re: RegExp }[] = [
  { roles: ["writer"], re: /\bwriter (\S+)/ },
  { roles: ["verifier", "sentenceJudge"], re: /\bVerifier and sentence judge (\S+)/i },
  { roles: ["readThrough"], re: /\bread-through (\S+)/ },
  { roles: ["evalJudge"], re: /\beval judge (\S+)/ },
];

function modelIds(note: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { roles, re } of ROLES) {
    const id = re.exec(note)?.[1]?.replace(/[.,;:]+$/, "");
    if (id && MODEL_ID_RE.test(id)) for (const r of roles) out[r] = id;
  }
  return out;
}

/** Throws when the report is not the expected shape. `skipped` names each metric whose phrase was not found. */
export function parseStepQReport(json: unknown): { results: EvalResultInput[]; skipped: string[] } {
  const r = ReportSchema.parse(json);
  const runAt = new Date(`${r.date}T00:00:00.000Z`);
  if (Number.isNaN(runAt.getTime())) throw new Error("step-q report: invalid date");
  const ids = modelIds(r.note);
  const results: EvalResultInput[] = [];
  const skipped: string[] = [];
  for (const c of COUNTS) {
    const m = c.re.exec(r.note);
    const value = m ? c.read(m) : null;
    if (value === null || !Number.isFinite(value)) { skipped.push(c.metric); continue; }
    results.push({ runAt, metric: c.metric, value, better: c.better, bar: c.bar, modelIds: { ...ids }, promptLockHash: r.fingerprint });
  }
  return { results, skipped };
}
