// Step J-a calibration: scores how close an item must be to a theme's centre to join it, with REAL Cohere Embed v4 vectors on the synthetic golden niches.
//   npm run eval:monitor-theme -- [--run]       (AWS: scripts/aws-eval.sh run monitor-theme --run)
// Without --run it only prints what it would do. Embeds about 160 short invented texts (a fraction of a cent) and prints counts and rates only.
// Bars: src/monitor/calibrate.ts (set before any run). The report goes to fixtures/monitor/results/ (gitignored).
import { mkdirSync, writeFileSync } from "node:fs";
import { bedrockEmbedder, awsCredentialsUsable } from "../src/ledger/embed";
import { embedModelId } from "../src/models";
import { CALIBRATION_BARS, CANDIDATES, collectSamples, percentiles, pickThreshold, scoreThresholds, type GroupVectors } from "../src/monitor/calibrate";
import { NICHES, loadGolden } from "../fixtures/insights/load";

if (process.env.DEPLOY_ENV === "production") throw new Error("eval:monitor-theme must not run against production");
const run = process.argv.includes("--run");

type Item = { niche: string; key: string; text: string };
const groupsOf: Array<{ niche: string; name: string; keys: string[] }> = [];
const strayKeys: Array<{ niche: string; key: string }> = [];
const texts = new Map<string, Item>();
for (const niche of NICHES) {
  const g = loadGolden(niche);
  const quote = new Map(g.evidence.map((e) => [e.key, e.quote]));
  const injected = new Set(g.injected);
  const inGroup = new Set<string>();
  for (const grp of [...g.expectedSegments, ...g.expectedObjections]) {
    const keys = grp.evidence.filter((k) => quote.has(k) && !injected.has(k));
    keys.forEach((k) => inGroup.add(k));
    groupsOf.push({ niche, name: grp.name, keys });
  }
  for (const k of [...g.decoy, ...g.noise]) if (quote.has(k) && !injected.has(k) && !inGroup.has(k)) strayKeys.push({ niche, key: k });
  for (const [k, q] of quote) texts.set(`${niche}:${k}`, { niche, key: k, text: q });
}
const needed = new Set<string>([...groupsOf.flatMap((g) => g.keys.map((k) => `${g.niche}:${k}`)), ...strayKeys.map((s) => `${s.niche}:${s.key}`)]);
console.log(`monitor theme calibration: ${groupsOf.length} groups, ${strayKeys.length} stray items, ${needed.size} texts to embed, model ${embedModelId()}`);
console.log(`bars (set before any run): recall >= ${CALIBRATION_BARS.recall}, false joins <= ${CALIBRATION_BARS.falseJoin}, at least ${CALIBRATION_BARS.minSameSamples} same-topic samples; candidates ${CANDIDATES.join(", ")}`);
if (!run) { console.log("dry run: nothing embedded (add --run)"); process.exit(0); }
if (!(await awsCredentialsUsable())) { console.error("no usable AWS credentials"); process.exit(1); }

const ids = [...needed].sort();
const embed = bedrockEmbedder();
const vec = new Map<string, number[]>();
for (let i = 0; i < ids.length; i += 32) {
  const batch = ids.slice(i, i + 32);
  const out = await embed(batch.map((id) => texts.get(id)!.text), "document");
  batch.forEach((id, j) => vec.set(id, out[j]!));
}
const groups: GroupVectors[] = groupsOf.map((g) => ({ niche: g.niche, name: g.name, vectors: g.keys.map((k) => vec.get(`${g.niche}:${k}`)!) }));
const strays = strayKeys.map((s) => ({ niche: s.niche, vector: vec.get(`${s.niche}:${s.key}`)! }));
const samples = collectSamples(groups, strays);
const scores = scoreThresholds(samples);
const verdict = pickThreshold(scores, samples.same.length);

console.log(`samples: same-topic ${samples.same.length}, other-topic ${samples.other.length}`);
console.log("same-topic cosine", JSON.stringify(percentiles(samples.same, [0.01, 0.05, 0.1, 0.5])));
console.log("other-topic cosine", JSON.stringify(percentiles(samples.other, [0.5, 0.9, 0.95, 0.99])));
for (const s of scores) console.log(`threshold ${s.threshold.toFixed(2)}: recall ${s.recall.toFixed(3)} ${JSON.stringify(s.recallCi)}  false joins ${s.falseJoin.toFixed(3)} ${JSON.stringify(s.falseJoinCi)}`);
console.log(`verdict: ${verdict.passed ? "PASSED" : "NOT PASSED"} - ${verdict.reason}`);

const dir = new URL("../fixtures/monitor/results/", import.meta.url);
mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
writeFileSync(new URL(`theme-match-${stamp}.json`, dir), JSON.stringify({ stamp, model: embedModelId(), bars: CALIBRATION_BARS, samples: { same: samples.same.length, other: samples.other.length }, same: percentiles(samples.same, [0.01, 0.05, 0.1, 0.5]), other: percentiles(samples.other, [0.5, 0.9, 0.95, 0.99]), scores, verdict }, null, 1));
process.exit(0);
