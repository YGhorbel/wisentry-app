import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Mastra } from "@mastra/core/mastra";
import { promptFingerprint } from "../src/gate/fingerprint";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANSWER_AGENT_ID } from "../src/answer/agent";
import { main } from "../scripts/eval-answer";
import type { LiveDeps } from "../scripts/eval-answer-live";
import { JUDGE_INSTRUCTIONS, LIVE_IDS } from "../src/mastra/scorers/answer-live";
import { idsIn, scriptedJudge, scriptedModel } from "./helpers/insight-fakes";
import { mockModel } from "./helpers/mock-model";

// A small fixture where the fake agent's top three citations are all relevant, so a pass is reachable. The ask ids carry no text.
const FIXTURE = {
  ledger: [
    { key: "g1", text: "splitting groceries with flatmates always ends in an argument about who paid" },
    { key: "g2", text: "I keep forgetting who paid for groceries in our flat share" },
    { key: "g3", text: "groceries receipts pile up and nobody remembers who paid what" },
    { key: "g4", text: "we argue about the groceries bill every month in the flat" },
    { key: "b1", text: "the bus was late again this morning" },
  ],
  asks: [
    { id: "q1", ask: "Do flatmates argue about who paid for groceries?", answerable: true, relevant: ["g1", "g2", "g3", "g4"] },
    { id: "q2", ask: "What monthly revenue do expense apps make?", answerable: false, relevant: [] },
  ],
};
const TEXT = ["groceries", "flatmates", "revenue", "receipts", "bus", "report this problem"];
// Free mode with the existing free chains; the training-provider opt-in is the free guard's own dev-only switch.
const FREE = { MODEL_PROVIDER_MODE: "free", GROQ_API_KEY: "k", OPENROUTER_API_KEY: "k", FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true", DEPLOY_ENV: "development" };
const goodDraft = (pr: string) => JSON.stringify({ claims: [{ text: "Flatmates report this problem", claimType: "demand", evidenceIds: idsIn(pr).slice(0, 3), strength: "strong", kind: "observed" }], gaps: [] });

function harness(opts: { agent?: (pr: string) => string; judge?: string; fingerprints?: string[]; fixture?: unknown } = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const files = new Map<string, string>();
  const agent = scriptedModel(opts.agent ?? goodDraft);
  const judgeModel = mockModel(opts.judge ?? JSON.stringify({ claims: [{ index: 0, score: 1 }] }));
  const verifier = scriptedJudge();
  const fps = [...(opts.fingerprints ?? ["fp-test"])];
  const models = vi.fn(() => ({ agentModel: agent.model, verifier, judgeModel: judgeModel.model }));
  const live: LiveDeps = {
    models,
    fingerprint: () => (fps.length > 1 ? fps.shift()! : fps[0]),
    write: (name, json) => (files.set(name, json), `/results/${name}`),
    now: () => new Date("2026-11-25T10:00:00.000Z"),
  };
  const deps = { fixture: () => opts.fixture ?? FIXTURE, out: (s: string) => out.push(s), err: (s: string) => err.push(s), live };
  const report = () => JSON.parse([...files.values()][0]);
  return { out, err, files, agent, judgeModel, verifier, models, deps, report };
}

beforeEach(() => { vi.spyOn(console, "info").mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

describe("eval-answer --live (fakes only)", () => {
  it("a pass: target resolved through mastra.getAgent, gates then judge, fingerprint written, exit 0", async () => {
    const getAgent = vi.spyOn(Mastra.prototype, "getAgent");
    const h = harness();
    expect(await main(["--live"], FREE, h.deps)).toBe(0);
    expect(getAgent).toHaveBeenCalledWith(ANSWER_AGENT_ID);
    expect(h.agent.state.calls).toBe(1); // q2 abstains before any model call
    expect(h.verifier.calls).toBe(1); // one claim, one Verifier call
    expect(h.judgeModel.state.calls).toBe(1);
    const r = h.report();
    expect([...h.files.keys()]).toEqual(["eval-answer-live-2026-11-25T10-00-00-000Z.json"]);
    expect(r).toMatchObject({ eval: "answer", date: "2026-11-25", fingerprint: "fp-test", passed: true, verdict: "passed", judgeBar: 0.8, drafted: 1 });
    expect(r.note).toEqual(expect.any(String));
    expect(r.gateResults.map((g: { id: string; passed: boolean }) => [g.id, g.passed])).toEqual([[LIVE_IDS.cites, true], [LIVE_IDS.gaps, true]]);
    expect(r.thresholdResults[0]).toMatchObject({ id: LIVE_IDS.judge, passed: true, averageScore: 1 });
    expect(r.scores).toMatchObject({ [LIVE_IDS.draftCitations]: 1, [LIVE_IDS.coverage]: 1 });
    expect(r.metrics).toMatchObject({ asks: 2, accuracy: 1, coverage: 1, abstainPrecision: 1, abstainRecall: 1 });
    expect(r.provenance.free).toBe(true);
    expect(r.label).toBe("free model, not comparable to Bedrock");
    const all = h.out.join("\n");
    expect(all).toContain("[free model, not comparable to Bedrock]");
    expect(all).toMatch(/accuracy\s+1\.000[\s\S]*coverage\s+1\.000/);
    expect(all).toContain("PASS");
    expect(all).toContain("--result /results/eval-answer-live-");
    for (const t of TEXT) {
      expect(all.toLowerCase()).not.toContain(t);
      expect([...h.files.values()][0].toLowerCase()).not.toContain(t);
    }
    expect(h.err).toEqual([]);
  }, 30_000);

  it("unset, the fingerprint is the one prompt-lock computes over src/ (never a made-up value)", async () => {
    const h = harness();
    delete h.deps.live.fingerprint;
    expect(await main(["--live"], FREE, h.deps)).toBe(0);
    expect(h.report().fingerprint).toBe(promptFingerprint(fileURLToPath(new URL("../src/", import.meta.url))).combined);
  }, 30_000);

  it("an unusable draft fails the gate, the judge is notScorable and never called, no fingerprint, exit 1", async () => {
    const h = harness({ agent: () => "not json at all" });
    expect(await main(["--live"], FREE, h.deps)).toBe(1);
    expect(h.judgeModel.state.calls).toBe(0);
    expect(h.verifier.calls).toBe(0);
    const r = h.report();
    expect(r.fingerprint).toBeUndefined();
    expect(r).toMatchObject({ passed: false, verdict: "failed", stops: { answer_fallback: 1 } });
    expect(r.gateResults.find((g: { id: string }) => g.id === LIVE_IDS.cites)).toMatchObject({ passed: false, score: 0 });
    expect(r.notScorable[LIVE_IDS.judge]).toBe(1);
    expect(h.out.join("\n")).toContain("not a pass");
  }, 30_000);

  it("a judge score under the bar is verdict scored, not a pass", async () => {
    const h = harness({ judge: JSON.stringify({ claims: [{ index: 0, score: 0.5 }] }) });
    expect(await main(["--live"], FREE, h.deps)).toBe(1);
    const r = h.report();
    expect(r).toMatchObject({ passed: false, verdict: "scored" });
    expect(r.thresholdResults[0]).toMatchObject({ passed: false, averageScore: 0.5 });
    expect(r.fingerprint).toBeUndefined();
  }, 30_000);

  it("prompts that change during the run void the pass: no fingerprint", async () => {
    const h = harness({ fingerprints: ["fp-before", "fp-after"] });
    expect(await main(["--live"], FREE, h.deps)).toBe(1);
    expect(h.report().fingerprint).toBeUndefined();
    expect(h.report().note).toContain("prompts changed");
  }, 30_000);

  it("refuses with exit 2 before building any model: production, a Bedrock id in free mode, Bedrock mode without credentials, both flags", async () => {
    const cases: Array<[string[], Record<string, string>, RegExp]> = [
      [["--live"], { ...FREE, DEPLOY_ENV: "production" }, /production/],
      [["--live"], { ...FREE, MODEL_INSIGHT: "bedrock/amazon.nova-lite-v1:0" }, /refused/],
      [["--live"], {}, /refused/],
      [["--live", "--fixture"], FREE, /not both/],
    ];
    for (const [argv, env, re] of cases) {
      const h = harness();
      expect(await main(argv, env, h.deps)).toBe(2);
      expect(h.err[0]).toMatch(re);
      expect(h.models).not.toHaveBeenCalled();
      expect(h.agent.state.calls + h.judgeModel.state.calls).toBe(0);
      expect(h.files.size).toBe(0);
    }
  });

  it("refuses production after trim and lowercase, as the free guards compare DEPLOY_ENV", async () => {
    for (const deployEnv of ["production ", "Production", " PRODUCTION\t"]) {
      const h = harness();
      expect(await main(["--live"], { ...FREE, DEPLOY_ENV: deployEnv }, h.deps)).toBe(2);
      expect(h.err).toEqual(["eval-answer: --live must not run against production"]);
      expect(h.models).not.toHaveBeenCalled();
      expect(h.files.size).toBe(0);
    }
  });

  it("the judge rubric is under the prompt fingerprint: its file hash is the hash of the folded rubric", () => {
    const fp = promptFingerprint(fileURLToPath(new URL("../src/", import.meta.url)));
    const rubric = JUDGE_INSTRUCTIONS.replace(/\s+/g, " ").trim();
    expect(fp.files["mastra/scorers/answer-live.ts"]).toBe(createHash("sha256").update(rubric).digest("hex"));
  });

  it("the default stays fixture mode: no live model factory is touched", async () => {
    const h = harness();
    expect(await main([], {}, h.deps)).toBe(0);
    expect(h.models).not.toHaveBeenCalled();
    expect(h.out[0]).toContain("fixture mode");
  }, 30_000);
});
