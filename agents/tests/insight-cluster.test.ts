import { describe, expect, it } from "vitest";
import { embedPending, FAKE_SPACE, withSpace } from "../src/ledger/embed";
import { memoryLedgerStore } from "../src/ledger/store";
import { createBudget, DEFAULT_BUDGET } from "../src/listener/budget";
import { clusterEvidence, prepareEmbeddings } from "../src/insights/cluster";
import { bagOfWordsEmbedder, rid, seedLedger } from "./helpers/insight-fakes";

const RENT = ["splitting rent with roommates is painful and stressful", "roommates rent splitting painful stressful every month", "stressful painful rent splitting among roommates"];
const CATS = ["cat feeder battery died quickly", "the cat feeder battery dies quickly again", "battery of my cat feeder died quickly"];
const SKIN = ["retinol made my skin peel badly", "my skin peel after retinol badly", "peel skin badly retinol"];

async function world(texts: string[]) {
  const p = `test-insight-${rid()}`;
  const ledger = memoryLedgerStore();
  const rows = await seedLedger(ledger, p, texts.map((text) => ({ text })));
  await embedPending(ledger, bagOfWordsEmbedder(), { projectId: p });
  return { p, ledger, ids: rows.map((r) => r.id) };
}

describe("clusterEvidence (I01)", () => {
  it("three paraphrased quotes form one cluster, an unrelated one stays out", async () => {
    const { p, ledger, ids } = await world([...RENT, "completely different topic about sourdough baking"]);
    const r = await clusterEvidence(ledger, p, ids);
    expect(r.clusters).toEqual([ids.slice(0, 3).sort()]);
    expect(r.unclustered).toBe(1);
  });
  it("clusters below minSize are dropped and counted", async () => {
    const { p, ledger, ids } = await world([...RENT, CATS[0], CATS[1]]);
    const r = await clusterEvidence(ledger, p, ids);
    expect(r.clusters).toHaveLength(1);
    expect(r.unclustered).toBe(2);
  });
  it("never more than maxClusters, largest first", async () => {
    const { p, ledger, ids } = await world([...RENT, ...CATS, ...SKIN, "peel skin badly retinol again"]);
    const r = await clusterEvidence(ledger, p, ids, { maxClusters: 2 });
    expect(r.clusters).toHaveLength(2);
    expect(r.clusters[0].length).toBeGreaterThanOrEqual(r.clusters[1].length);
    expect(r.clusters[0].length).toBe(4); // the skin cluster has four members
    expect(r.unclustered).toBe(ids.length - r.clusters.flat().length);
  });
  it("order is stable across runs and across input order", async () => {
    const { p, ledger, ids } = await world([...RENT, ...CATS, ...SKIN]);
    const one = await clusterEvidence(ledger, p, ids);
    const two = await clusterEvidence(ledger, p, [...ids].reverse());
    expect(two).toEqual(one);
  });
  it("another project's evidence never joins a cluster", async () => {
    const a = await world([...RENT]);
    const bId = `test-insight-${rid()}`;
    const rowsB = await seedLedger(a.ledger, bId, RENT.map((text) => ({ text })));
    await embedPending(a.ledger, bagOfWordsEmbedder(), { projectId: bId });
    const r = await clusterEvidence(a.ledger, a.p, [...a.ids, ...rowsB.map((x) => x.id)]);
    expect(r.clusters.flat().some((id) => rowsB.some((x) => x.id === id))).toBe(false);
    expect(r.unclustered).toBe(3);
  });
  it("unembedded evidence is unclustered, not guessed", async () => {
    const p = `test-insight-${rid()}`;
    const ledger = memoryLedgerStore();
    const rows = await seedLedger(ledger, p, RENT.map((text) => ({ text })));
    const r = await clusterEvidence(ledger, p, rows.map((x) => x.id));
    expect(r).toEqual({ clusters: [], unclustered: 3 });
  });
});

describe("prepareEmbeddings", () => {
  it("embeds pending rows of the project within the budget and spends it", async () => {
    const p = `test-insight-${rid()}`;
    const ledger = memoryLedgerStore();
    await seedLedger(ledger, p, RENT.map((text) => ({ text })));
    const budget = createBudget({ ...DEFAULT_BUDGET });
    const embedder = bagOfWordsEmbedder();
    expect(await prepareEmbeddings({ ledger, embedder, budget }, p)).toEqual({ embedded: 3, skipped: false });
    expect(budget.spent().embedTexts).toBe(3);
    expect(await prepareEmbeddings({ ledger, embedder, budget }, p)).toEqual({ embedded: 0, skipped: false });
    expect(embedder.calls).toHaveLength(1);
  });
  it("no embedder: skipped with a reason, not guessed", async () => {
    const p = `test-insight-${rid()}`;
    const ledger = memoryLedgerStore();
    await seedLedger(ledger, p, RENT.map((text) => ({ text })));
    expect(await prepareEmbeddings({ ledger, budget: createBudget({ ...DEFAULT_BUDGET }) }, p)).toEqual({ embedded: 0, skipped: true, reason: "no_embedder" });
  });
  it("a spent embedding budget skips and makes no call", async () => {
    const p = `test-insight-${rid()}`;
    const ledger = memoryLedgerStore();
    await seedLedger(ledger, p, RENT.map((text) => ({ text })));
    const embedder = bagOfWordsEmbedder();
    const r = await prepareEmbeddings({ ledger, embedder, budget: createBudget({ ...DEFAULT_BUDGET, maxEmbedTexts: 0 }) }, p);
    expect(r).toMatchObject({ skipped: true, reason: "budget" });
    expect(embedder.calls).toHaveLength(0);
  });
  it("an embedder failure is raised, not swallowed", async () => {
    const p = `test-insight-${rid()}`;
    const ledger = memoryLedgerStore();
    await seedLedger(ledger, p, RENT.map((text) => ({ text })));
    await expect(prepareEmbeddings({ ledger, embedder: withSpace(async () => { throw new Error("down"); }, FAKE_SPACE), budget: createBudget({ ...DEFAULT_BUDGET }) }, p)).rejects.toThrow(/embedding batch failed/);
  });
});
