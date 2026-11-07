import { afterEach, describe, expect, it, vi } from "vitest";
import { createWorkflow } from "@mastra/core/workflows";
import { verifyClaims, createVerifyClaimsStep, VerifyInputSchema, VerifyOutputSchema, type VerifyDeps } from "../src/ledger/verify";
import type { Judge, JudgeResult } from "../src/ledger/judge";
import { memoryLedgerStore, type LedgerStore } from "../src/ledger/store";
import { newEvidenceId, newSourceId, type ClaimInput } from "../src/ledger/schema";

const NOW = new Date("2026-11-07T00:00:00Z");
const P = "test-ledger-verify";
const usage = { inputTokens: 10, outputTokens: 5 };
const verdict = (v: "supported" | "partial" | "unsupported"): JudgeResult => ({ kind: "verdict", verdict: v, reason: "because of the quotes", model: "fake/judge", usage });

/** n evidence rows, each in its own thread, published on `published`. */
async function world(n = 3, published = "2026-10-20T00:00:00Z", store: LedgerStore = memoryLedgerStore(), projectId = P) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const text = `Thread ${i}: the price is too high for students ${i}`;
    const s = await store.addSource({ id: newSourceId(), projectId, url: `https://example.com/t/${i}`, sourceType: "fixture", fetchedAt: published, publishedAt: published, language: "en", text, textHash: `h${projectId}${i}`, threadKey: `t${i}` });
    ids.push((await store.addEvidence({ projectId, sourceId: s.id, quote: "price is too high", kind: "observed", confidence: 0.9 })).id);
  }
  return { store, ids };
}
const claim = (ids: string[], over: Partial<ClaimInput> = {}): ClaimInput => ({ text: "Students say the price is too high.", claimType: "objection", evidenceIds: ids, strength: "moderate", kind: "observed", ...over });
const judgeOf = (r: JudgeResult) => { const fn = vi.fn(async () => r); return fn as typeof fn & Judge; };
const deps = (store: LedgerStore, judge: Judge, extra: Partial<VerifyDeps> = {}): VerifyDeps => ({ store, judge, now: () => NOW, ...extra });

afterEach(() => vi.restoreAllMocks());

describe("verifyClaims", () => {
  it("verifies a supported claim with enough independent sources and saves it", async () => {
    const { store, ids } = await world(3);
    const judge = judgeOf(verdict("supported"));
    const out = await verifyClaims({ projectId: P, runId: "r1", claims: [claim(ids)] }, deps(store, judge));
    expect(out.claims[0]).toMatchObject({ status: "verified", kind: "observed", strength: "moderate", reasons: [], caveats: [] });
    expect(out.claims[0].judge).toMatchObject({ verdict: "supported", model: "fake/judge" });
    expect(out.counts).toEqual({ verified: 1, downgraded: 0, rejected: 0, unverified: 0, invalid: 0 });
    expect(out.gaps).toEqual([]);
    expect(out.usage).toEqual(usage);
    expect((await store.getClaims(P, "r1"))[0].status).toBe("verified");
  });

  it("rejects an invented (well-formed but unknown) evidence id without calling the judge", async () => {
    const { store, ids } = await world(3);
    const judge = judgeOf(verdict("supported"));
    const out = await verifyClaims({ projectId: P, runId: "r1", claims: [claim([...ids, newEvidenceId()])] }, deps(store, judge));
    expect(out.claims[0]).toMatchObject({ status: "rejected", reasons: ["unknown_evidence_id"] });
    expect(out.gaps).toEqual([{ claimId: out.claims[0].id, reason: "unknown_evidence_id" }]);
    expect(judge).not.toHaveBeenCalled();
  });

  it("rejects evidence that belongs to another project", async () => {
    const mine = await world(1, "2026-10-20T00:00:00Z", memoryLedgerStore(), "test-ledger-other");
    const out = await verifyClaims({ projectId: P, runId: "r1", claims: [claim(mine.ids, { claimType: "fact" })] }, deps(mine.store, judgeOf(verdict("supported"))));
    expect(out.claims[0]).toMatchObject({ status: "rejected", reasons: ["unknown_evidence_id"] });
  });

  it("downgrades a partial claim: kind and strength step down and the judge's reason becomes a caveat", async () => {
    const { store, ids } = await world(3);
    const out = await verifyClaims({ projectId: P, runId: "r1", claims: [claim(ids)] }, deps(store, judgeOf(verdict("partial"))));
    expect(out.claims[0]).toMatchObject({ status: "downgraded", kind: "inferred", strength: "weak", reasons: ["judge_partial"] });
    expect(out.claims[0].caveats[0]).toContain("because of the quotes");
    expect(out.counts.downgraded).toBe(1);
  });

  it("rejects what the judge calls unsupported and lists it as a gap", async () => {
    const { store, ids } = await world(3);
    const out = await verifyClaims({ projectId: P, runId: "r1", claims: [claim(ids)] }, deps(store, judgeOf(verdict("unsupported"))));
    expect(out.claims[0]).toMatchObject({ status: "rejected", reasons: ["judge_unsupported"] });
    expect(out.gaps).toEqual([{ claimId: out.claims[0].id, reason: "judge_unsupported" }]);
  });

  it("keeps a claim unverified, never accepted, when the judge fails", async () => {
    const { store, ids } = await world(3);
    const out = await verifyClaims({ projectId: P, runId: "r1", claims: [claim(ids)] }, deps(store, judgeOf({ kind: "unverified", cause: "fallback" })));
    expect(out.claims[0]).toMatchObject({ status: "unverified", reasons: ["judge_unavailable"] });
    expect(out.gaps).toEqual([{ claimId: out.claims[0].id, reason: "judge_unavailable" }]);
    expect(out.counts.unverified).toBe(1);
  });

  it("downgrades a claim below its source threshold, and two downgrades step the kind down twice", async () => {
    const one = await world(1);
    const judge = judgeOf(verdict("supported"));
    const a = await verifyClaims({ projectId: P, runId: "r1", claims: [claim(one.ids, { claimType: "demand" })] }, deps(one.store, judge));
    expect(a.claims[0]).toMatchObject({ status: "downgraded", reasons: ["below_threshold"], kind: "inferred" });
    expect(a.claims[0].caveats).toContain("1 of 3 sources");
    const old = await world(1, "2025-01-01T00:00:00Z");
    const b = await verifyClaims({ projectId: P, runId: "r2", claims: [claim(old.ids, { claimType: "demand" })] }, deps(old.store, judge));
    expect(b.claims[0].reasons).toEqual(expect.arrayContaining(["below_threshold", "stale_data"]));
    expect(b.claims[0]).toMatchObject({ status: "downgraded", kind: "hypothesised", strength: "weak" });
  });

  it("collapses quotes from one thread into one source", async () => {
    const store = memoryLedgerStore();
    const text = "one thread says the price is too high and also that price is too high again";
    const s = await store.addSource({ id: newSourceId(), projectId: P, url: "https://example.com/x", sourceType: "fixture", fetchedAt: "2026-10-20T00:00:00Z", publishedAt: "2026-10-20T00:00:00Z", language: "en", text, textHash: "hx", threadKey: "same" });
    const e1 = await store.addEvidence({ projectId: P, sourceId: s.id, quote: "the price is too high", kind: "observed", confidence: 0.9 });
    const e2 = await store.addEvidence({ projectId: P, sourceId: s.id, quote: "again", kind: "observed", confidence: 0.9 });
    const out = await verifyClaims({ projectId: P, runId: "r", claims: [claim([e1.id, e2.id], { claimType: "demand" })] }, deps(store, judgeOf(verdict("supported"))));
    expect(out.claims[0].caveats).toContain("1 of 3 sources");
  });

  it("counts a structurally invalid claim as invalid and keeps going", async () => {
    const { store, ids } = await world(3);
    const bad = { ...claim(ids), evidenceIds: ["evidence-7"] };
    const out = await verifyClaims({ projectId: P, runId: "r1", claims: [bad, claim(ids)] }, deps(store, judgeOf(verdict("supported"))));
    expect(out.counts).toMatchObject({ invalid: 1, verified: 1 });
    expect(out.gaps).toContainEqual({ index: 0, reason: "invalid_claim" });
    expect(out.claims).toHaveLength(1);
  });

  it("fails loudly when the store fails: nothing is silently rejected or accepted", async () => {
    const { store, ids } = await world(3);
    const broken: LedgerStore = { ...store, getEvidence: async () => { throw new Error("db down"); } };
    await expect(verifyClaims({ projectId: P, runId: "r1", claims: [claim(ids)] }, deps(broken, judgeOf(verdict("supported"))))).rejects.toThrow("db down");
    const noSave: LedgerStore = { ...store, saveClaims: async () => { throw new Error("write failed"); } };
    await expect(verifyClaims({ projectId: P, runId: "r1", claims: [claim(ids)] }, deps(noSave, judgeOf(verdict("supported"))))).rejects.toThrow("write failed");
  });

  it("logs counts and rule names only, never claim or quote text", async () => {
    const { store, ids } = await world(3);
    const lines: string[] = [];
    vi.spyOn(console, "info").mockImplementation((...a) => void lines.push(a.join(" ")));
    vi.spyOn(console, "log").mockImplementation((...a) => void lines.push(a.join(" ")));
    await verifyClaims({ projectId: P, runId: "r1", claims: [claim(ids)] }, deps(store, judgeOf(verdict("supported"))));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) { expect(l).not.toContain("Students say"); expect(l).not.toContain("price is too high"); }
  });
});

describe("verifyClaims workflow step", () => {
  it("runs inside a workflow and returns the typed output", async () => {
    const { store, ids } = await world(3);
    const step = createVerifyClaimsStep(deps(store, judgeOf(verdict("supported"))));
    expect(step.id).toBe("verifyClaims");
    const wf = createWorkflow({ id: "t-verify", inputSchema: VerifyInputSchema, outputSchema: VerifyOutputSchema }).then(step).commit();
    const r = await (await wf.createRun()).start({ inputData: { projectId: P, runId: "r1", claims: [claim(ids)] } });
    expect(r.status).toBe("success");
    expect((r as { result: { counts: { verified: number } } }).result.counts.verified).toBe(1);
  });
});
