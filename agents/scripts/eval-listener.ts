// Brick 5 eval. Two parts, one run, nothing tuned (accuracy work is deferred until paid models).
//  A. Replay run on research/g1-runs for four niche Briefs with a SCRIPTED classifier: mechanics only (pages read, freshness, dedup).
//     No stored post text goes to any model in part A.
//  B. The real cheap-tier classifier on the 64 labelled thread TITLES (g1-pilot-labels.csv, labels are the assistant's; YOUR_LABEL is empty).
//     Title only: none of the 64 threads has a saved page in g1-runs. Titles go to the hosted model; they are never printed or written out.
// Prints counts and rates only. Throwaway ids (eval-listener-<niche>-<stamp>), in-memory stores: no database rows are read or written.
// Usage: set -a; . ../.env; set +a; npx tsx scripts/eval-listener.ts
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { emptyBrief } from "../src/brief/schema";
import { memoryLedgerStore } from "../src/ledger/store";
import { DEFAULT_BUDGET } from "../src/listener/budget";
import { toBuyerStage, createClassifierAgent, makeClassify, type Classify, type BuyerStage } from "../src/listener/classifier";
import { g1RunsDir, replayAdapter } from "../src/listener/sources/replay";
import { wilson } from "../src/listener/stats";
import { memoryListenerStore } from "../src/listener/store";
import { createListenerWorkflow, type ListenerRunResult } from "../src/listener/workflow";
import { modelFor } from "../src/models";

if (process.env.DEPLOY_ENV === "production") throw new Error("eval:listener must not run against production");
const stamp = Date.now().toString(36);
const OUT_DIR = new URL("../fixtures/listener/results/", import.meta.url).pathname;
const LABELS = process.env.LISTENER_LABELS ?? "/home/yassinegprd/wisentry/docs/agents/g1-pilot-labels.csv";
const BRIEFS = JSON.parse(readFileSync(new URL("../fixtures/listener/briefs.json", import.meta.url), "utf8")) as { niche: string; problem: string; audience: string; keywords: string[] }[];
const f = <T,>(value: T) => ({ status: "observed" as const, value, quote: "q" });
const result: Record<string, unknown> = { stamp, clock: "2026-11-04T12:00:00Z" };

// ---------- Part A: replay on the saved research runs, scripted classifier ----------
const g1 = g1RunsDir(process.env);
if (!g1) console.log("part A skipped: research/g1-runs not found (set LISTENER_REPLAY_DIR)");
else {
  const NICHE_KEYWORDS: Record<string, string[]> = { finance: ["budgeting app", "best budget app"], language: ["language learning app"], pet: ["pet tracker app", "dog collar"], skincare: ["skincare app"] };
  const scripted: Classify = async () => ({ kind: "ok", out: { reason: "scripted", label: "other", intentStrength: "none", fit: false, quote: "" }, usage: { inputTokens: 0, outputTokens: 0 } });
  const rows: Record<string, unknown>[] = [];
  for (const b of BRIEFS) {
    const projectId = `eval-listener-${b.niche}-${stamp}`;
    const brief = { ...emptyBrief({ projectId, createdBy: "site" }), problem: f(b.problem), audience: f(b.audience), keywords: f(NICHE_KEYWORDS[b.niche] ?? b.keywords) };
    const store = memoryListenerStore();
    const deps = {
      adapters: [replayAdapter({ dir: g1, fetchedAt: "2026-11-03T18:00:00Z" })], store, ledger: memoryLedgerStore(), classify: scripted, classifierModel: "scripted/none",
      briefs: { latest: async () => brief }, clock: () => new Date("2026-11-04T12:00:00Z"), budget: { ...DEFAULT_BUDGET },
    };
    const r = await (await createListenerWorkflow(deps).createRun()).start({ inputData: { projectId } });
    if (r.status !== "success") throw new Error(`workflow ${r.status}`);
    const res = r.result as ListenerRunResult;
    const c = res.counts;
    rows.push({ niche: b.niche, status: res.status, stopReason: res.stopReason ?? null, pagesRead: c.pagesRead ?? 0, pagesTotal: c.pagesTotal ?? 0, hits: c.hits ?? 0, fresh: c.newPosts ?? 0, staleBeforeFetch: c.staleBeforeFetch ?? 0, staleAfterFetch: c.staleAfterFetch ?? 0, ageUnknown: c.ageUnknown ?? 0, nearDuplicates: c.nearDuplicates ?? 0, duplicates: c.duplicates ?? 0, blocked: c.blocked ?? 0, notFound: c.notFound ?? 0 });
  }
  result.partA = rows;
  console.log("A. replay on g1-runs (counts):"); for (const r of rows) console.log(JSON.stringify(r));
}

// ---------- Part B: classifier on the labelled titles ----------
function parseCsv(text: string): string[][] {
  const out: string[][] = []; let row: string[] = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cur); cur = ""; }
    else if (ch === "\n") { row.push(cur); out.push(row); row = []; cur = ""; }
    else if (ch !== "\r") cur += ch;
  }
  if (cur || row.length) { row.push(cur); out.push(row); }
  return out;
}
const csv = parseCsv(readFileSync(LABELS, "utf8"));
const head = csv[0]; const col = (n: string) => head.indexOf(n);
const rowsB = csv.slice(1).filter((r) => r.length >= head.length).map((r) => ({ niche: r[col("niche")], title: r[col("thread_title")], mine: r[col("my_label_P1_P2_No")] as BuyerStage, yours: r[col("YOUR_LABEL")].trim() }));
const yourFilled = rowsB.filter((r) => r.yours).length;

const MODEL = modelFor("cheap");
const classify = makeClassify(createClassifierAgent(MODEL as never), MODEL);
const fitOf = (niche: string) => { const b = BRIEFS.find((x) => x.niche === niche) ?? BRIEFS[0]; return { problem: b.problem, audience: b.audience, keywords: b.keywords }; };
const preds: (BuyerStage | "fallback" | "blocked" | "error")[] = new Array(rowsB.length);
let inTok = 0, outTok = 0;
const t0 = Date.now();
let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (next < rowsB.length) {
    const i = next++;
    const res = await classify({ title: rowsB[i].title, text: "" }, fitOf(rowsB[i].niche));
    if (res.kind === "ok") preds[i] = toBuyerStage(res.out); else preds[i] = res.kind === "blocked" ? "blocked" : res.kind;
    inTok += res.kind === "ok" || ("usage" in res && res.usage) ? (res.usage?.inputTokens ?? 0) : 0;
    outTok += "usage" in res && res.usage ? res.usage.outputTokens : 0;
  }
}));
const ms = Date.now() - t0;

const answered = rowsB.map((r, i) => ({ ...r, pred: preds[i] })).filter((r) => r.pred === "P1" || r.pred === "P2" || r.pred === "No");
const unanswered = rowsB.length - answered.length;
const prf = (isPos: (l: BuyerStage) => boolean) => {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of answered) { const t = isPos(r.mine), p = isPos(r.pred as BuyerStage); if (t && p) tp++; else if (!t && p) fp++; else if (t && !p) fn++; else tn++; }
  return { tp, fp, fn, tn, precision: tp + fp ? +(tp / (tp + fp)).toFixed(3) : null, precisionWilson95: wilson(tp, tp + fp), recall: tp + fn ? +(tp / (tp + fn)).toFixed(3) : null, recallWilson95: wilson(tp, tp + fn), nPositive: tp + fn, nPredictedPositive: tp + fp };
};
const confusion: Record<string, Record<string, number>> = {};
for (const r of answered) { confusion[r.mine] ??= {}; confusion[r.mine][r.pred as string] = (confusion[r.mine][r.pred as string] ?? 0) + 1; }
result.partB = {
  model: MODEL, input: "title only", n: rowsB.length, answered: answered.length, unanswered, unansweredByKind: preds.reduce<Record<string, number>>((m, p) => (["fallback", "blocked", "error"].includes(p as string) ? ((m[p as string] = (m[p as string] ?? 0) + 1), m) : m), {}),
  labelSource: "my_label_P1_P2_No (the assistant's labels)", yourLabelFilled: yourFilled,
  labelCounts: rowsB.reduce<Record<string, number>>((m, r) => ((m[r.mine] = (m[r.mine] ?? 0) + 1), m), {}),
  "P1+P2 vs No": prf((l) => l !== "No"), "P1 vs rest": prf((l) => l === "P1"), confusion,
  tokens: { input: inTok, output: outTok }, seconds: +(ms / 1000).toFixed(1),
};
console.log("B. classifier on the labelled titles:", JSON.stringify(result.partB, null, 1));
if (yourFilled === 0) console.log("NOTE: YOUR_LABEL is empty in all rows; these numbers use the assistant's labels only.");

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(`${OUT_DIR}eval-listener-${stamp}.json`, JSON.stringify(result, null, 1));
