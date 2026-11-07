import { Agent } from "@mastra/core/agent";
import { RequestContext } from "@mastra/core/request-context";
import { describe, expect, it } from "vitest";
import { EvidenceIdGuard, LEDGER_PROJECT_KEY } from "../src/ledger/guard";
import { memoryLedgerStore, type LedgerStore } from "../src/ledger/store";
import { newEvidenceId, newSourceId } from "../src/ledger/schema";
import { mockModel } from "./helpers/mock-model";

const A = "test-ledger-guard-a";
const B = "test-ledger-guard-b";

async function known(projectId = A) {
  const store = memoryLedgerStore();
  const s = await store.addSource({ id: newSourceId(), projectId, url: "https://example.com/a", sourceType: "fixture", fetchedAt: "2026-11-01T00:00:00Z", text: "the price is too high", textHash: "h", threadKey: "t" });
  const ev = await store.addEvidence({ projectId, sourceId: s.id, quote: "price is too high", kind: "observed", confidence: 1 });
  return { store, id: ev.id };
}
const asJson = (ids: unknown[]) => JSON.stringify({ claims: [{ text: "Price is a barrier", evidenceIds: ids }] });

async function run(reply: string, store: LedgerStore, opts: { projectId?: string | null; requireCitation?: boolean; knownIds?: LedgerStore["knownIds"] } = {}) {
  const m = mockModel(reply);
  const guard = new EvidenceIdGuard({ knownIds: opts.knownIds ?? store.knownIds.bind(store), requireCitation: opts.requireCitation });
  const agent = new Agent({ id: "claimer", name: "claimer", instructions: "x", model: m.model, outputProcessors: [guard] });
  const rc = new RequestContext();
  if (opts.projectId !== null) rc.set(LEDGER_PROJECT_KEY, opts.projectId ?? A);
  const res = await agent.generate("go", { requestContext: rc });
  return { res, calls: m.state.calls };
}

describe("EvidenceIdGuard", () => {
  it("lets an answer through when every cited id exists in this project", async () => {
    const { store, id } = await known();
    const { res } = await run(asJson([id]), store);
    expect(res.tripwire).toBeUndefined();
    expect(res.text).toContain(id);
  });

  it("lets plain text with no ids through", async () => {
    const { store } = await known();
    const { res } = await run("Nothing to cite here.", store);
    expect(res.tripwire).toBeUndefined();
  });

  it("blocks an invented but well-formed id, and the message does not repeat it", async () => {
    const { store, id } = await known();
    const fake = newEvidenceId();
    const { res } = await run(asJson([id, fake]), store);
    expect(res.tripwire?.reason).toMatch(/not in the ledger/);
    expect(res.tripwire?.reason).not.toContain(fake);
    expect(res.tripwire?.metadata).toMatchObject({ unknown: 1 });
  });

  it("blocks a malformed id in an evidenceIds list", async () => {
    const { store } = await known();
    const { res } = await run(asJson(["evidence-7"]), store);
    expect(res.tripwire?.metadata).toMatchObject({ malformed: 1 });
  });

  it("blocks an id-shaped token in free text that is not in the ledger", async () => {
    const { store } = await known();
    const { res } = await run(`As shown in ${newEvidenceId()}, people complain.`, store);
    expect(res.tripwire).toBeDefined();
  });

  it("blocks a half-formed ev_ token in free text", async () => {
    const { store } = await known();
    const { res } = await run("See ev_short for details.", store);
    expect(res.tripwire?.metadata).toMatchObject({ malformed: 1 });
  });

  it("blocks another project's id", async () => {
    const other = await known(B);
    const { res } = await run(asJson([other.id]), other.store, { projectId: A });
    expect(res.tripwire).toBeDefined();
  });

  it("fails closed when the request has no project id", async () => {
    const { store, id } = await known();
    const { res } = await run(asJson([id]), store, { projectId: null });
    expect(res.tripwire?.reason).toMatch(/project/i);
  });

  it("fails closed when the project id is empty or not a string", async () => {
    const { store, id } = await known();
    expect((await run(asJson([id]), store, { projectId: "" })).res.tripwire).toBeDefined();
  });

  it("fails closed when the ledger lookup throws, without leaking the error", async () => {
    const { store, id } = await known();
    const { res } = await run(asJson([id]), store, { knownIds: async () => { throw new Error("db password=hunter2"); } });
    expect(res.tripwire?.reason).toMatch(/ledger unavailable/i);
    expect(JSON.stringify(res.tripwire)).not.toContain("hunter2");
  });

  it("blocks an answer with more than 200 ids", async () => {
    const { store } = await known();
    const { res } = await run(asJson(Array.from({ length: 201 }, newEvidenceId)), store);
    expect(res.tripwire?.reason).toMatch(/too many/i);
  });

  it("requires a citation when asked to", async () => {
    const { store } = await known();
    expect((await run("A claim with no evidence.", store, { requireCitation: true })).res.tripwire?.reason).toMatch(/cites no evidence/);
    expect((await run("A claim with no evidence.", store)).res.tripwire).toBeUndefined();
  });

  it("checks ids anywhere in nested JSON under evidenceIds", async () => {
    const { store, id } = await known();
    const nested = JSON.stringify({ sections: [{ claims: [{ evidenceIds: [id] }, { evidenceIds: [newEvidenceId()] }] }] });
    expect((await run(nested, store)).res.tripwire).toBeDefined();
  });

  it("blocks ids hidden behind JSON unicode escapes, in the key and in the id", async () => {
    const { store } = await known();
    const fake = newEvidenceId();
    const escaped = String.raw`{"evidenc\u0065Ids":["\u0065v_${fake.slice(3)}"]}`;
    expect(JSON.parse(escaped).evidenceIds[0]).toBe(fake); // what a downstream JSON.parse would see
    expect((await run(escaped, store)).res.tripwire).toBeDefined();
    const quotes = String.raw`{"evidenceIds":[\u0022${fake}\u0022]}`;
    expect((await run(quotes, store)).res.tripwire).toBeDefined();
  });

  it("does not take long on crafted input and blocks oversized answers", async () => {
    const { store } = await known();
    const t0 = Date.now();
    const { res } = await run('"evidenceIds":['.repeat(20_000), store);
    expect(Date.now() - t0).toBeLessThan(6000); // the quadratic version took 17 s; this bound survives a loaded CI box
    expect(res.tripwire).toBeDefined();
    const huge = await run("a".repeat(1_100_000), store);
    expect(huge.res.tripwire?.reason).toMatch(/too large/i);
  }, 30_000);

  it("blocks an unterminated evidenceIds list", async () => {
    const { store } = await known();
    expect((await run('{"claims":[{"evidenceIds":["x"', store)).res.tripwire).toBeDefined();
  });
});
