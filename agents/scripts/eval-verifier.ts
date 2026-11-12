// Brick 4 eval: the Verifier on the labelled fixture claims, with a REAL judge from another model family. One run, nothing tuned.
// Deterministic outcomes (claims decided without the judge) must match 100%; the judge's agreement with the labels is reported as a number.
// Throwaway project ids, in-memory store: no database rows are read or written. Free Ollama Cloud models only.
// Usage: set -a; . ../.env; set +a; npx tsx scripts/eval-verifier.ts
import { writeFileSync } from "node:fs";
import { runFixtures } from "../fixtures/claims/load";
import { createJudgeAgent, makeJudge } from "../src/ledger/judge";
import { memoryLedgerStore } from "../src/ledger/store";
import { assertBedrockOnly, assertVerifierIndependent, familyOf, modelFor, verifierModel } from "../src/models";

assertBedrockOnly();
assertVerifierIndependent();
const MODEL = verifierModel();
const OUT = process.env.EVAL_OUT ?? new URL("../fixtures/claims/results/eval-verifier-result.json", import.meta.url).pathname;
const stamp = Date.now().toString(36);
const judge = makeJudge(createJudgeAgent(MODEL as never), MODEL);

const t0 = Date.now();
const { rows, usage } = await runFixtures(memoryLedgerStore(), judge, `eval-verifier-${stamp}`, `eval-verifier-other-${stamp}`);
const ms = Date.now() - t0;

// Wilson 95% interval. n is small, so read it as a wide band.
const wilson = (k: number, n: number) => {
  if (!n) return null;
  const z = 1.96, p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [+((c - m) / d).toFixed(3), +((c + m) / d).toFixed(3)];
};
const sameSet = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

// 1. Deterministic: claims the judge never saw.
const det = rows.filter((r) => !r.judgeReached);
const detOk = det.filter((r) => r.got.status === r.expected.status && sameSet(r.got.reasons, r.expected.reasons));

// 2. Judge: claims it saw and that carry a label. Claims that exist only for the scripted outage case in CI are left out here.
const seen = rows.filter((r) => r.judgeReached && r.judgeLabel && !r.scripted);
const agreed = seen.filter((r) => r.judgeVerdict === r.judgeLabel);
const unverified = seen.filter((r) => r.got.status === "unverified");
const perLabel: Record<string, { n: number; agreed: number }> = {};
for (const r of seen) { const k = r.judgeLabel!; perLabel[k] ??= { n: 0, agreed: 0 }; perLabel[k].n++; if (r.judgeVerdict === k) perLabel[k].agreed++; }
const confusion: Record<string, number> = {};
for (const r of seen) { const k = `${r.judgeLabel}->${r.judgeVerdict ?? "unverified"}`; confusion[k] = (confusion[k] ?? 0) + 1; }
const unsafe = seen.filter((r) => r.judgeLabel === "unsupported" && r.judgeVerdict && r.judgeVerdict !== "unsupported").map((r) => r.name);

const summary = {
  judgeModel: MODEL, judgeFamily: familyOf(MODEL), generatorFamilies: { cheap: familyOf(modelFor("cheap")), mid: familyOf(modelFor("mid")) },
  claims: rows.length, ms,
  deterministic: { decidedWithoutJudge: det.length, matchedExpected: detOk.length, failures: det.filter((r) => !detOk.includes(r)).map((r) => r.name) },
  judge: { reached: seen.length, agreedWithLabel: agreed.length, agreement: seen.length ? +(agreed.length / seen.length).toFixed(3) : null, wilson95: wilson(agreed.length, seen.length), unverified: unverified.map((r) => ({ name: r.name, cause: r.judgeCause })), perLabel, confusion, unsupportedLabelledButNotRejected: unsafe },
  tokens: { judgeIn: usage.inputTokens, judgeOut: usage.outputTokens, perClaimIn: seen.length ? Math.round(usage.inputTokens / seen.length) : null, perClaimOut: seen.length ? Math.round(usage.outputTokens / seen.length) : null },
};
writeFileSync(OUT, JSON.stringify({ summary, rows }, null, 2));
console.log(JSON.stringify(summary, null, 2));
