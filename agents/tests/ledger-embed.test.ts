import { describe, expect, it } from "vitest";
import { EMBED_DIM } from "../src/models";
import { embedPending, fakeEmbedder, makeEmbedder, type Embedder } from "../src/ledger/embed";
import { memoryLedgerStore } from "../src/ledger/store";
import { newSourceId } from "../src/ledger/schema";

async function seed(n: number) {
  const store = memoryLedgerStore();
  const projectId = `test-ledger-${Math.random().toString(36).slice(2, 8)}`;
  const words = Array.from({ length: n }, (_, i) => `quote${i}`);
  const s = await store.addSource({ id: newSourceId(), projectId, url: "https://example.com/a", sourceType: "fixture", fetchedAt: "2026-11-01T00:00:00Z", text: words.join(" "), textHash: "h", threadKey: "t" });
  const ids: string[] = [];
  for (const w of words) ids.push((await store.addEvidence({ projectId, sourceId: s.id, quote: w, kind: "observed", confidence: 1 })).id);
  return { store, projectId, ids };
}

describe("embedPending", () => {
  it("embeds each pending row once, in batches, and never again on a second run", async () => {
    const { store } = await seed(5);
    const emb = fakeEmbedder();
    const r1 = await embedPending(store, emb, { batch: 2, model: "m" });
    expect(r1).toEqual({ embedded: 5 });
    expect(emb.calls.map((c) => c.length)).toEqual([2, 2, 1]);
    expect(emb.calls.flat()).toHaveLength(5);
    const r2 = await embedPending(store, emb, { batch: 2, model: "m" });
    expect(r2).toEqual({ embedded: 0 });
    expect(emb.calls).toHaveLength(3); // no new call
  });

  it("embeds documents with the document purpose", async () => {
    const { store } = await seed(1);
    const emb = fakeEmbedder();
    await embedPending(store, emb, { model: "m" });
    expect(emb.purposes).toEqual(["document"]);
  });

  it("throws on a wrong vector size and leaves the rows pending", async () => {
    const { store, projectId } = await seed(2);
    const bad: Embedder = async (t) => t.map(() => [0.1, 0.2, 0.3]);
    await expect(embedPending(store, bad, { model: "m" })).rejects.toThrow(/dimension/);
    expect((await store.pendingEmbeddings(10)).filter((p) => p.projectId === projectId)).toHaveLength(2);
  });

  it("throws when the embedder returns the wrong number of vectors", async () => {
    const { store } = await seed(3);
    const short: Embedder = async () => [new Array(EMBED_DIM).fill(0.1)];
    await expect(embedPending(store, short, { model: "m" })).rejects.toThrow(/returned 1 vectors for 3/);
  });

  it("surfaces an embedder failure, keeps earlier batches, and a retry only embeds the rest", async () => {
    const { store, projectId } = await seed(4);
    const ok = fakeEmbedder();
    let n = 0;
    const flaky: Embedder = async (t, p) => { if (++n === 2) throw new Error("throttled"); return ok(t, p); };
    await expect(embedPending(store, flaky, { batch: 2, model: "m" })).rejects.toThrow(/embedding batch failed \(Error\)/);
    expect((await store.pendingEmbeddings(10)).filter((p) => p.projectId === projectId)).toHaveLength(2);
    const retry = fakeEmbedder();
    expect(await embedPending(store, retry, { batch: 2, model: "m" })).toEqual({ embedded: 2 });
    expect(retry.calls.flat()).toHaveLength(2);
  });

  it("does not put text in error messages", async () => {
    const { store } = await seed(1);
    const boom: Embedder = async () => { throw new Error("provider echoed: quote0"); };
    const err = await embedPending(store, boom, { model: "m" }).catch((e: Error) => e);
    expect((err as Error).message).toMatch(/embedding batch failed/);
    expect((err as Error).message).not.toContain("quote0");
  });
});

describe("makeEmbedder (Bedrock options)", () => {
  it("passes the Cohere input type and 1024 dimensions, and returns vectors in order", async () => {
    const seen: Array<{ values: string[]; providerOptions: unknown }> = [];
    const fakeEmbedMany = (async (a: { values: string[]; providerOptions: unknown }) => { seen.push(a); return { embeddings: a.values.map((_, i) => [i]) }; }) as never;
    const e = makeEmbedder({} as never, fakeEmbedMany);
    expect(await e(["a", "b"], "document")).toEqual([[0], [1]]);
    await e(["q"], "query");
    expect(seen[0].providerOptions).toEqual({ amazonBedrock: { inputType: "search_document", outputDimension: EMBED_DIM, truncate: "END" } });
    expect(seen[1].providerOptions).toEqual({ amazonBedrock: { inputType: "search_query", outputDimension: EMBED_DIM, truncate: "END" } });
  });
});

describe("embedPending is scoped by project when asked", () => {
  it("embeds only the given project's rows and leaves the other project pending", async () => {
    const { memoryLedgerStore } = await import("../src/ledger/store");
    const { newSourceId } = await import("../src/ledger/schema");
    const store = memoryLedgerStore();
    for (const p of ["test-embed-a", "test-embed-b"]) {
      const s = await store.addSource({ id: newSourceId(), projectId: p, url: "https://example.com/t", sourceType: "fixture", fetchedAt: "2026-11-01T00:00:00Z", text: `hello ${p} world`, textHash: `h-${p}`, threadKey: "t", language: "en" });
      await store.addEvidence({ projectId: p, sourceId: s.id, quote: `hello ${p}`, kind: "observed", confidence: 0.5 });
    }
    const emb = fakeEmbedder();
    const r = await embedPending(store, emb, { model: "m", projectId: "test-embed-a" });
    expect(r.embedded).toBe(1);
    expect(emb.calls.flat()).toEqual(["hello test-embed-a"]);
    expect((await store.pendingEmbeddings(10, "test-embed-b")).length).toBe(1);
    expect((await store.pendingEmbeddings(10, "test-embed-a")).length).toBe(0);
  });
});
