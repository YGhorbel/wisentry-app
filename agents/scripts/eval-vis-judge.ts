// V2-e: scores a mention judge on the labelled set (fixtures/visibility/judge-set.jsonl) through the real pipeline.
//   npm run eval:vis-judge -- --judge llm|laya [--run] [--limit N] [--set <labelled real set>] [--allow-engine-vendor] [--laya-revision typed-decisions=<sha>,multilingual=<sha>] [--laya-version X]
// Without --run it only prints what it would do. llm: the visibility judge on Bedrock (MODEL_VIS_JUDGE; needs AWS credentials)
// laya: a local laya-serve (VIS_LAYA=1, VIS_LAYA_URL, default http://127.0.0.1:8000); free, nothing leaves your PC.
// Prints counts and rates only. The report goes to fixtures/visibility/results/ (gitignored).
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
import { isBedrockModel, resolveModel } from "../src/bedrock-model";
import { requireModelKeys } from "../src/insights/preflight";
import { awsCredentialsUsable } from "../src/ledger/embed";
import { costOf, priceFor } from "../src/visibility/eval/prices";
import { evaluateSet, percentile } from "../src/visibility/eval/run";
import { summarize, type EvalRow, type Prop, type Summary } from "../src/visibility/eval/score";
import { loadRealSet, loadSet } from "../src/visibility/eval/set";
import { createVisJudgeAgent, makeLlmJudge, type MentionJudge } from "../src/visibility/judge/llm";
import { layaConfigFromEnv, makeLayaJudge } from "../src/visibility/judge/laya";
import { assertVisJudgeIndependent, visJudgeModel } from "../src/visibility/judge/real";

const arg = (n: string): string | undefined => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const flag = (n: string) => process.argv.includes(`--${n}`);
const which = arg("judge");
if (which !== "llm" && which !== "laya") { console.error("usage: eval-vis-judge --judge llm|laya [--run] [--limit N]"); process.exit(1); }
if (process.env.DEPLOY_ENV === "production") throw new Error("eval:vis-judge must not run against production");

// --set <file>: a real set exported by vis-live-run and labelled by the founder (block "real"); default is the synthetic set.
const setPath = arg("set");
const set = setPath ? loadRealSet(setPath) : loadSet(new URL("../fixtures/visibility/judge-set.jsonl", import.meta.url).pathname);
const limit = arg("limit") ? Number(arg("limit")) : undefined;
const used = set.slice(0, limit ?? set.length);
const entityRows = used.reduce((s, r) => s + Object.keys(r.labels).length, 0);

let judge: MentionJudge, label: string, endpoint: string;
if (which === "llm") {
  // The vendor rule protects real runs from a judge grading its own vendor's answers. This set is template-written text, not an engine's output,
  // so --allow-engine-vendor lets an evaluation use e.g. a Claude judge on Bedrock. The flag is printed in the report and never applies to production code.
  if (flag("allow-engine-vendor")) console.log("WARNING: --allow-engine-vendor: judge vendor check skipped (evaluation only)");
  else assertVisJudgeIndependent();
  const model = visJudgeModel();
  label = model; endpoint = "model provider";
  if (flag("run") && isBedrockModel(model) && !(await awsCredentialsUsable())) {
    console.error("AWS credentials were not found or cannot be resolved: sign in with your CLI (for example `aws sso login`) and set AWS_PROFILE and AWS_REGION");
    process.exit(1);
  }
  if (flag("run")) { try {
    requireModelKeys([model]);
  } catch (e) { console.error(e instanceof Error ? e.message : "missing key"); process.exit(1); } }
  judge = makeLlmJudge(createVisJudgeAgent(resolveModel(model)), model);
} else {
  const cfg = layaConfigFromEnv(process.env);
  label = "laya (typed-decisions; multilingual for non-English)"; endpoint = cfg.baseUrl;
  judge = makeLayaJudge(cfg);
}
console.log(`judge ${which}: ${label}\nendpoint: ${endpoint}\nset: ${used.length} answers, ${entityRows} entity rows (base ${used.filter((r) => r.block === "base").length}, hard ${used.filter((r) => r.block === "hard").length}, non-English ${used.filter((r) => r.lang !== "en").length})`);
if (!flag("run")) { console.log("dry run: nothing was called. Add --run."); process.exit(0); }

const sh = promisify(execFile);
const container = process.env.VIS_LAYA_CONTAINER?.trim();
const mem = async (): Promise<string | null> => {
  if (which !== "laya" || !container) return null;
  try { return (await sh("docker", ["stats", "--no-stream", "--format", "{{.MemUsage}}", container])).stdout.trim(); } catch { return null; }
};
const memBefore = await mem();
const started = new Date();
const run = await evaluateSet(set, judge, { ...(limit ? { limit } : {}), onProgress: (d, t) => { if (d % 10 === 0 || d === t) console.log(`  ${d}/${t}`); } });
const memAfter = await mem();

const pr = (p: Prop) => (p.value === null ? "n/a" : `${p.value.toFixed(3)} [${p.ci?.[0]}–${p.ci?.[1]}]`);
const line = (name: string, s: Summary) => `${name.padEnd(14)} n=${String(s.total).padStart(3)} cover ${s.coverage.toFixed(2)}  mention P ${pr(s.mention.precision)}  R ${pr(s.mention.recall)}  F1 ${pr(s.mention.f1)}  verdict ${pr(s.verdict)}  sentiment ${pr(s.sentiment)}  kappa ${s.kappa.toFixed(2)}`;
const cut = (f: (r: EvalRow) => boolean, t?: number) => summarize(run.rows.filter(f), t === undefined ? {} : { threshold: t });
const report: Record<string, unknown> = {
  judge: which, label, endpoint, vendorCheckSkipped: flag("allow-engine-vendor"), startedAt: started.toISOString(), answers: used.length, entityRows,
  laya: which === "laya" ? { revisions: arg("laya-revision") ?? null, version: arg("laya-version") ?? null, evidence: process.env.VIS_LAYA_EVIDENCE !== "0" } : undefined,
  latencyMs: { p50: percentile(run.latenciesMs, 0.5), p95: percentile(run.latenciesMs, 0.95), calls: run.judgeCalls },
  memory: { before: memBefore, after: memAfter }, causes: run.causes,
  pooled: cut(() => true), base: cut((r) => r.block === "base"), hard: cut((r) => r.block === "hard"), nonEnglish: cut((r) => r.lang !== "en"),
  byHardCase: Object.fromEntries(["unlike", "instead_of", "not_recommended", "sarcasm"].map((c) => [c, cut((r) => r.kase === c)])),
  ...(which === "laya" ? { pooledAt03: cut(() => true, 0.3), hardAt03: cut((r) => r.block === "hard", 0.3) } : {}),
};
console.log(`\n${line("pooled", report.pooled as Summary)}\n${line("base", report.base as Summary)}\n${line("hard", report.hard as Summary)}\n${line("non-English", report.nonEnglish as Summary)}`);
for (const [c, s] of Object.entries(report.byHardCase as Record<string, Summary>)) console.log(line(`  ${c}`, s));
if (which === "laya") console.log(`\nat mention threshold 0.3:\n${line("pooled", report.pooledAt03 as Summary)}\n${line("hard", report.hardAt03 as Summary)}`);
const price = which === "llm" ? priceFor(visJudgeModel()) : undefined;
const usd = price ? costOf(run, price) : undefined;
console.log(`tokens: ${run.inputTokens} in, ${run.outputTokens} out over ${run.judgeCalls} calls; ` + (usd === undefined ? "cost: unknown price (set VIS_PRICE_IN_PER_M and VIS_PRICE_OUT_PER_M)" : `estimated cost $${usd.toFixed(4)}, $${(usd / Math.max(1, run.judgeCalls)).toFixed(5)} per call`));
report.usage = { inputTokens: run.inputTokens, outputTokens: run.outputTokens, estimatedUsd: usd ?? null, price: price ?? null };
const p = (report.pooled as Summary);
console.log(`\npassage agreement ${pr(p.passage)} vs first-passage rule ${pr(p.passageBaseline)}; position exact ${pr(p.position)}; calibration ECE ${p.calibration.ece === null ? "n/a" : p.calibration.ece.toFixed(3)} (n=${p.calibration.n})`);
console.log(`latency p50 ${(report.latencyMs as { p50: number | null }).p50?.toFixed(0) ?? "n/a"} ms, p95 ${(report.latencyMs as { p95: number | null }).p95?.toFixed(0) ?? "n/a"} ms over ${run.judgeCalls} calls; unavailable causes: ${JSON.stringify(run.causes)}; memory ${memBefore ?? "not measured"} -> ${memAfter ?? "not measured"}`);

const OUT = new URL("../fixtures/visibility/results/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const file = `${OUT}vis-judge-${which}-${Date.now().toString(36)}.json`;
writeFileSync(file, JSON.stringify({ ...report, rows: run.rows.map((r) => ({ id: r.id, entity: r.entity, block: r.block, case: r.kase, label: r.label.verdict, pred: r.pred?.verdict ?? null, mentionProb: r.pred?.mentionProb ?? null })) }, null, 1));
console.log(`report: ${file}`);
