// Labelling helper for the real set exported by vis-live-run (runs on your PC, no AWS, no cost).
// Usage: npx tsx scripts/label-vis-set.ts <real-set.jsonl>
// For each answer you have not labelled yet it prints the text, then asks one verdict per tracked entity. Progress is saved after every
// answer, so you can stop (Ctrl+C) and continue later. Verdicts: 1 positive, 2 neutral, 3 negative, 4 mixed, 5 other_meaning, 6 other_company, 7 no_info.
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";

const VERDICTS = ["positive", "neutral", "negative", "mixed", "other_meaning", "other_company", "no_info"] as const;
const path = process.argv[2];
if (!path) { console.error("usage: label-vis-set.ts <real-set.jsonl>"); process.exit(1); }
const rows = readFileSync(path, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as { id: string; brand: { name: string }; competitors: { name: string }[]; text: string; yourLabels: Record<string, { verdict: string }> });
const rl = createInterface({ input: process.stdin, output: process.stdout });
const todo = rows.filter((r) => [r.brand.name, ...r.competitors.map((c) => c.name)].some((n) => !r.yourLabels?.[n]));
console.log(`${rows.length - todo.length} of ${rows.length} answers already labelled; ${todo.length} to go.\n1 positive  2 neutral  3 negative  4 mixed  5 other_meaning (an everyday word)  6 other_company  7 no_info (not discussed)\n`);
let n = 0;
for (const r of todo) {
  n++;
  console.log(`\n=== answer ${n} of ${todo.length} ===\n${r.text}\n`);
  r.yourLabels ??= {};
  for (const name of [r.brand.name, ...r.competitors.map((c) => c.name)]) {
    if (r.yourLabels[name]) continue;
    for (;;) {
      const a = (await rl.question(`  ${name}: `)).trim();
      const v = VERDICTS[Number(a) - 1] ?? VERDICTS.find((x) => x === a);
      if (v) { r.yourLabels[name] = { verdict: v }; break; }
      console.log("  enter 1 to 7");
    }
  }
  writeFileSync(path, rows.map((x) => JSON.stringify(x)).join("\n") + "\n");
}
rl.close();
console.log("\nall answers labelled. Score the judge: npm run eval:vis-judge -- --judge llm --set " + path + " --run");
