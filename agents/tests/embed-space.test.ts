import { describe, expect, it } from "vitest";
import { embedPending, fakeEmbedder, withSpace } from "../src/ledger/embed";
import { bedrockSpace, checkVector, EmbedSpaceSchema, sameSpace, spaceKey, type EmbedSpace } from "../src/ledger/space";
import { memoryLedgerStore } from "../src/ledger/store";
import { newSourceId } from "../src/ledger/schema";

const COHERE: EmbedSpace = { model: "cohere.embed-v4:0", version: "bedrock-d12", dims: 1024 };
const ARCTIC: EmbedSpace = { model: "Snowflake/snowflake-arctic-embed-m-v2.0", version: "int8@95c274148085", dims: 768 };
const vec = (dims: number, seed: number): number[] => Array.from({ length: dims }, (_, i) => Math.sin(seed * (i + 1)));

async function seed(n: number) {
  const store = memoryLedgerStore();
  const projectId = `test-space-${Math.random().toString(36).slice(2, 8)}`;
  const words = Array.from({ length: n }, (_, i) => `quote${i}`);
  const s = await store.addSource({ id: newSourceId(), projectId, url: "https://example.com/a", sourceType: "fixture", fetchedAt: "2026-11-01T00:00:00Z", text: words.join(" "), textHash: "h", threadKey: "t" });
  const ids: string[] = [];
  for (const w of words) ids.push((await store.addEvidence({ projectId, sourceId: s.id, quote: w, kind: "observed", confidence: 1 })).id);
  return { store, projectId, ids };
}

describe("embedding space identity", () => {
  it("a space names its model, version and dimensions, and only the two stored sizes are accepted", () => {
    expect(EmbedSpaceSchema.parse(COHERE)).toEqual(COHERE);
    expect(EmbedSpaceSchema.parse(ARCTIC)).toEqual(ARCTIC);
    expect(() => EmbedSpaceSchema.parse({ ...ARCTIC, dims: 384 })).toThrow();
    expect(() => EmbedSpaceSchema.parse({ ...ARCTIC, model: "" })).toThrow();
    expect(sameSpace(COHERE, { ...COHERE })).toBe(true);
    expect(sameSpace(COHERE, { ...COHERE, version: "other" })).toBe(false);
    expect(spaceKey(ARCTIC)).toBe("Snowflake/snowflake-arctic-embed-m-v2.0@int8@95c274148085/768");
  });

  it("the Bedrock space is Cohere Embed v4 at 1024 (D12), named by EMBED_MODEL when set", () => {
    expect(bedrockSpace({})).toEqual(COHERE);
    expect(bedrockSpace({ EMBED_MODEL: "cohere.embed-v4:1" }).model).toBe("cohere.embed-v4:1");
  });

  it("a vector must have its space's size and finite values", () => {
    expect(() => checkVector(vec(768, 1), COHERE)).toThrow(/dimension 768 does not match 1024/);
    expect(() => checkVector([...vec(767, 1), Number.NaN], ARCTIC)).toThrow(/non-finite/);
    expect(() => checkVector(vec(768, 1), ARCTIC)).not.toThrow();
  });

  it("every embedder carries its space; withSpace attaches one to a plain function", async () => {
    expect(fakeEmbedder().space).toEqual({ model: "test/fake-embed", version: "1", dims: 1024 });
    expect(fakeEmbedder(ARCTIC).space).toEqual(ARCTIC);
    expect((await fakeEmbedder(ARCTIC)(["a"], "document"))[0]).toHaveLength(768);
    const e = withSpace(async (t) => t.map(() => vec(768, 2)), ARCTIC);
    expect(e.space).toEqual(ARCTIC);
  });
});

describe("the store never compares vectors from two spaces", () => {
  it("setEmbedding stores the space with the vector and refuses a vector of another size", async () => {
    const { store, projectId, ids } = await seed(1);
    await expect(store.setEmbedding(projectId, ids[0]!, vec(1024, 1), ARCTIC)).rejects.toThrow(/dimension/);
    await store.setEmbedding(projectId, ids[0]!, vec(768, 1), ARCTIC);
    expect((await store.getVectors(projectId, ids, ARCTIC)).get(ids[0]!)).toHaveLength(768);
    expect((await store.getVectors(projectId, ids, COHERE)).size).toBe(0); // filtered, never compared
  });

  it("nearest and searchEvidence only see rows of the query's space, and refuse a query vector of another size", async () => {
    const { store, projectId, ids } = await seed(3);
    await store.setEmbedding(projectId, ids[0]!, vec(1024, 1), COHERE);
    await store.setEmbedding(projectId, ids[1]!, vec(768, 1), ARCTIC);
    await store.setEmbedding(projectId, ids[2]!, vec(768, 3), ARCTIC);
    expect((await store.nearest(projectId, vec(768, 1), 10, ARCTIC)).map((r) => r.id)).toEqual([ids[1], ids[2]]);
    expect((await store.nearest(projectId, vec(1024, 1), 10, COHERE)).map((r) => r.id)).toEqual([ids[0]]);
    await expect(store.nearest(projectId, vec(1024, 1), 10, ARCTIC)).rejects.toThrow(/dimension/);
    const hits = await store.searchEvidence(projectId, { vector: vec(768, 1), space: ARCTIC, k: 10 });
    expect(hits.map((h) => h.id)).toEqual([ids[1], ids[2]]);
    // Same size, another model or version: still another space, so nothing is compared.
    expect(await store.searchEvidence(projectId, { vector: vec(768, 1), space: { ...ARCTIC, version: "int8@other" }, k: 10 })).toEqual([]);
  });

  it("a vector query without its space is refused", async () => {
    const { store, projectId } = await seed(1);
    await expect(store.searchEvidence(projectId, { vector: vec(1024, 1), k: 5 })).rejects.toThrow(/space/);
  });

  it("nearestToEvidence compares a row only with rows of its own space", async () => {
    const { store, projectId, ids } = await seed(3);
    await store.setEmbedding(projectId, ids[0]!, vec(768, 1), ARCTIC);
    await store.setEmbedding(projectId, ids[1]!, vec(768, 1.001), ARCTIC);
    await store.setEmbedding(projectId, ids[2]!, vec(1024, 1), COHERE);
    expect((await store.nearestToEvidence(projectId, ids[0]!, 5)).map((r) => r.id)).toEqual([ids[1]]);
    expect(await store.nearestToEvidence(projectId, ids[2]!, 5)).toEqual([]);
  });

  it("pending in a space means no vector in that space: a mode switch re-embeds, and the old vector is replaced", async () => {
    const { store, projectId, ids } = await seed(2);
    await store.setEmbedding(projectId, ids[0]!, vec(1024, 1), COHERE);
    expect((await store.pendingEmbeddings(10, projectId)).map((p) => p.id)).toEqual([ids[1]]); // no space: rows with no vector at all
    expect((await store.pendingEmbeddings(10, projectId, ARCTIC)).map((p) => p.id).sort()).toEqual([...ids].sort());
    expect((await store.pendingEmbeddings(10, projectId, COHERE)).map((p) => p.id)).toEqual([ids[1]]);
    await store.setEmbedding(projectId, ids[0]!, vec(768, 1), ARCTIC);
    expect((await store.getVectors(projectId, ids, COHERE)).size).toBe(0);
    expect((await store.pendingEmbeddings(10, projectId, COHERE)).map((p) => p.id).sort()).toEqual([...ids].sort());
  });
});

describe("embedPending writes the embedder's own space", () => {
  it("re-embeds rows stored in another space, and a second run does nothing", async () => {
    const { store, projectId, ids } = await seed(3);
    await store.setEmbedding(projectId, ids[0]!, vec(1024, 1), COHERE);
    const local = fakeEmbedder(ARCTIC);
    expect(await embedPending(store, local, { projectId })).toEqual({ embedded: 3 });
    expect((await store.getVectors(projectId, ids, ARCTIC)).size).toBe(3);
    expect(await embedPending(store, local, { projectId })).toEqual({ embedded: 0 });
  });

  it("an embedder whose vectors do not fit its space is refused and the rows stay pending", async () => {
    const { store, projectId } = await seed(2);
    const liar = withSpace(async (t) => t.map(() => vec(1024, 1)), ARCTIC);
    await expect(embedPending(store, liar, { projectId })).rejects.toThrow(/dimension/);
    expect(await store.pendingEmbeddings(10, projectId, ARCTIC)).toHaveLength(2);
  });
});
