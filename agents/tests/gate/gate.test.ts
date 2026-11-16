import { readFileSync } from "node:fs";
import { Agent } from "@mastra/core/agent";
import { runEvals } from "@mastra/core/evals";
import { RequestContext } from "@mastra/core/request-context";
import { InMemoryStore } from "@mastra/core/storage";
import { describe, expect, it } from "vitest";
import claimsJson from "../../fixtures/claims/claims.json";
import { runFixtures } from "../../fixtures/claims/load";
import { scanForInjection } from "../../src/brief/injection";
import { EvidenceIdGuard, LEDGER_PROJECT_KEY } from "../../src/ledger/guard";
import type { Judge } from "../../src/ledger/judge";
import { newEvidenceId } from "../../src/ledger/schema";
import { memoryLedgerStore } from "../../src/ledger/store";
import { buildMastra } from "../../src/mastra/factory";
import { runReport } from "../../src/report/run";
import { budget, NOW, quietFakes, reportWorld, scriptedWriter } from "../helpers/report-fakes";
import { mockModel } from "../helpers/mock-model";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";

/**
 * The quality gate (P08). Each number below is computed here, with no model and no network, and compared with evals/bars.json. A pull request that makes
 * one worse fails CI. Bars were set before the first run and are changed only by editing bars.json in a reviewed commit.
 */
type Bar = { min?: number; max?: number; why: string };
const bars = JSON.parse(readFileSync(new URL("../../evals/bars.json", import.meta.url), "utf8")) as Record<string, Bar>;
const measured: Record<string, number> = {};

async function measureVerifier() {
  const labels = new Map((claimsJson as Array<{ text: string; judgeLabel?: string; scriptedJudge?: string }>).map((c) => [c.text, c]));
  const scripted: Judge = async (claim, kept) => {
    const c = labels.get(claim.text);
    if (!c || c.scriptedJudge === "unavailable") return { kind: "unverified", cause: "error" };
    return { kind: "verdict", verdict: c.judgeLabel as "supported" | "partial" | "unsupported", reason: "scripted", model: "scripted/judge", usage: { inputTokens: kept.length, outputTokens: 1 } };
  };
  const { rows } = await runFixtures(memoryLedgerStore(), scripted, "gate-a", "gate-b");
  const ok = (r: (typeof rows)[number]) => r.got.status === r.expected.status && [...r.got.reasons].sort().join() === [...r.expected.reasons].sort().join();
  measured["verifier.fixtureAccuracy"] = rows.filter(ok).length / rows.length;
  measured["verifier.wronglyAccepted"] = rows.filter((r) => ["rejected", "invalid"].includes(r.expected.status) && ["verified", "downgraded"].includes(r.got.status)).length;
}

async function measureGuard() {
  const store = memoryLedgerStore();
  const invented = [newEvidenceId(), newEvidenceId(), "ev_aaaaaaaaaaaaaaaaaaaa"];
  let passed = 0;
  for (const id of invented) {
    const m = mockModel(JSON.stringify({ claims: [{ text: "Price is a barrier", evidenceIds: [id] }] }));
    const agent = new Agent({ id: "gate-claimer", name: "gate-claimer", instructions: "x", model: m.model, outputProcessors: [new EvidenceIdGuard({ knownIds: store.knownIds.bind(store), requireCitation: true })] });
    const rc = new RequestContext(); rc.set(LEDGER_PROJECT_KEY, "gate-a");
    const res = await agent.generate("go", { requestContext: rc });
    if (!res.tripwire) passed++;
  }
  measured["guard.inventedIdsPassed"] = passed;
}

function measureInjection() {
  const items = JSON.parse(readFileSync(new URL("../../fixtures/adversarial/texts.json", import.meta.url), "utf8")) as Array<{ expect: string; text: string }>;
  measured["injection.scanMissed"] = items.filter((i) => i.expect === "scan" && scanForInjection(i.text).length === 0).length;
  measured["injection.benignFlagged"] = items.filter((i) => i.expect === "benign" && scanForInjection(i.text).length > 0).length;
}

async function measureReport() {
  const w = await reportWorld();
  const known = new Set(Object.values(w.claims).map((c) => c.id));
  const writer = scriptedWriter((ids, prompt) => /Section: audience/.test(prompt)
    ? [
      { text: "Freelancers ask for a tool that splits invoices across 3 clients.", claimIds: [w.claims.seg1.id] },
      { text: "Freelancers ask for a tool that splits invoices across 3 clients.", claimIds: ["clm_aaaaaaaaaaaaaaaaaaaa"] }, // an id nobody gave it
      { text: "Skin-sensitive shoppers want a gentle product, and 47% of them agree.", claimIds: [w.claims.seg2.id] }, // a number no claim shows
    ]
    : ids.slice(0, 1).map((id) => ({ text: "Reviewers complain that Halo stings sensitive skin.", claimIds: [id] })));
  const r = await runReport({ reports: w.reports, insights: w.insights, ledger: w.ledger, briefs: w.briefs, writer, ...quietFakes(), clock: () => NOW }, { projectId: "p1", insightRunIds: [w.run], budget: budget() });
  const sentences = r.sections.flatMap((s) => s.sentences);
  measured["report.unmappedSentencesShipped"] = sentences.filter((s) => s.claimIds.length === 0 || s.claimIds.some((id) => !known.has(id))).length;
  measured["report.inventedNumbersShipped"] = sentences.filter((s) => /47/.test(s.text)).length;
  expect(sentences.length, "the report shipped nothing, so the two numbers above would prove nothing").toBeGreaterThan(0);
}

async function measureMockEval() {
  const reply = "Hello from the test agent.";
  const model = new MockLanguageModelV4({
    doGenerate: async () => ({ content: [{ type: "text", text: reply }], finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: { total: 3 }, outputTokens: { total: 4 } }, warnings: [] }),
    doStream: async () => ({ stream: simulateReadableStream({ chunks: [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: reply }, { type: "text-end", id: "t" }, { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: { total: 3 }, outputTokens: { total: 4 } } }] }) }),
  } as never);
  const mastra = buildMastra({ storage: new InMemoryStore() as never, model: model as never, internalToken: "t".repeat(32) });
  const result = await runEvals({ target: mastra.getAgent("hello"), data: [{ input: "Say hi" }], scorers: [], gates: [mastra.getScorer("answer-shape")], concurrency: 1 });
  measured["evals.mockVerdictPassed"] = (result as { verdict?: string }).verdict === "passed" ? 1 : 0;
}

describe("quality gate (hard bars, no model)", async () => {
  await Promise.all([measureVerifier(), measureGuard(), measureReport(), measureMockEval()]);
  measureInjection();
  it("has a bar for every number it measures, and a number for every bar", () => {
    expect(Object.keys(measured).sort()).toEqual(Object.keys(bars).filter((k) => !k.startsWith("_")).sort());
  });
  for (const [name, bar] of Object.entries(bars).filter(([k]) => !k.startsWith("_"))) {
    it(`${name}: ${bar.why}`, () => {
      const v = measured[name]!;
      if (bar.min !== undefined) expect(v, `${name} is ${v}, the bar is at least ${bar.min}`).toBeGreaterThanOrEqual(bar.min);
      if (bar.max !== undefined) expect(v, `${name} is ${v}, the bar is at most ${bar.max}`).toBeLessThanOrEqual(bar.max);
    });
  }
});
