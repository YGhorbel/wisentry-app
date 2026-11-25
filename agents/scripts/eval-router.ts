// Founder chat step 6: the ask router eval.
//   npm run eval:router            fixture mode (default): prints only, never writes, makes no call
//   npm run eval:router -- --live  live mode: the 50 frozen asks go to the router's real stage 3 model (founder decision 2026-11-25)
// Fixture mode: 50 frozen asks and their 100 paraphrases (scored apart) go through the real router with a bag-of-words fixture embedder and no
// stage 3 model, so it costs nothing. Live mode (src/ask-router/live-eval.ts) runs the guards first, then runEvals with an exact-id Quick
// Check, and writes a result file for the prompt lock. In free mode it checks training terms on the router chain only (the one chain it calls), so it
// needs no FREE_MODE_ALLOW_TRAINING_PROVIDERS; server boot still checks every chain. Both print counts, rates and widget ids only, never ask text. The bars in
// evals/router-bars.json are PROVISIONAL (set on these fixtures, to be re-set on the real embedder and model).
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import bars from "../evals/router-bars.json";
import { runFixtureEval, type Score } from "../src/ask-router/eval";
import { runLive, type LiveDeps } from "../src/ask-router/live-eval";

const USAGE = "usage: eval:router [--live]   (fixture mode by default; --live calls the router's model on the 50 frozen asks)";

/** `env` defaults to process.env; the rest of LiveDeps is for tests (a fake model, no pacing, a temp result dir). */
export type Deps = { out: (s: string) => void; err: (s: string) => void; env?: Record<string, string | undefined> } & Partial<Omit<LiveDeps, "out" | "err" | "env" | "bar">>;

const f = (x: number | null) => (x === null ? "n/a" : x.toFixed(3));

function line(name: string, s: Score): string {
  const ci = s.ci ? `[${f(s.ci[0])}, ${f(s.ci[1])}]` : "[n/a]";
  const st = s.stages;
  const rate = (k: number) => f(s.n ? k / s.n : null);
  return `${name.padEnd(11)} n=${s.n} exact=${f(s.exact)} wilson95=${ci} none_p=${f(s.none.precision)} none_r=${f(s.none.recall)} ` +
    `stage1=${rate(st["1"])} stage2=${rate(st["2"])} stage3=${rate(st["3"])} unrouted=${rate(st.unrouted)}`;
}

function misses(s: Score): string[] {
  const out: string[] = [];
  for (const [exp, row] of Object.entries(s.confusion)) {
    const wrong = Object.entries(row).filter(([got]) => got !== exp).map(([got, n]) => `${got}:${n}`);
    if (wrong.length) out.push(`  ${exp} -> ${wrong.join(" ")}`);
  }
  return out;
}

export async function main(argv: string[], deps: Deps): Promise<number> {
  let live: boolean | undefined;
  try {
    ({ values: { live } } = parseArgs({ args: argv, options: { live: { type: "boolean" } }, allowPositionals: false, strict: true }));
  } catch {
    deps.err(USAGE);
    return 2;
  }
  if (live) return runLive({ ...deps, env: deps.env ?? process.env, bar: bars["live.asks.exact_lo"] });

  const r = await runFixtureEval();
  deps.out(`router eval, fixture mode (embedder ${r.embedder}, no stage 3 model, $${r.dollarsPerAsk.toFixed(4)} per ask)`);
  for (const [name, s] of [["asks", r.asks], ["paraphrases", r.paraphrases]] as const) {
    deps.out(line(name, s));
    deps.out(`  by group: ${Object.entries(s.byGroup).map(([g, v]) => `${g} ${v.correct}/${v.n}`).join(", ")}`);
    for (const m of misses(s)) deps.out(m);
  }
  const checks: [string, number | null, number][] = [
    ["asks.exact_lo", r.asks.ci?.[0] ?? null, bars["asks.exact_lo"]],
    ["paraphrases.exact_lo", r.paraphrases.ci?.[0] ?? null, bars["paraphrases.exact_lo"]],
  ];
  let ok = true;
  deps.out(`bars (${String(bars._status).split(":")[0]}, evals/router-bars.json):`);
  for (const [name, got, bar] of checks) {
    const pass = got !== null && got >= bar;
    ok &&= pass;
    deps.out(`  ${name} ${f(got)} >= ${bar.toFixed(3)} ${pass ? "pass" : "FAIL"}`);
  }
  return ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), { out: (s) => console.log(s), err: (s) => console.error(s) });
}
