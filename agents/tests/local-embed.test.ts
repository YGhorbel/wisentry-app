// The local free-mode embedder (arctic-embed-m-v2.0 int8). Fakes only: no model is downloaded or loaded, nothing touches the network.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { embedderFromEnv, embedPending, fakeEmbedder, FAKE_SPACE } from "../src/ledger/embed";
import { ARCTIC, localEmbedder, localModelRoot, localSpace, readLocalManifest } from "../src/ledger/local-embed";
import { memoryLedgerStore } from "../src/ledger/store";
import { sameSpace } from "../src/ledger/space";
import { seedLedger } from "./helpers/insight-fakes";
import { fakeLoader, fakeModelRoot } from "./helpers/local-model";

const FREE = { MODEL_PROVIDER_MODE: "free", FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true" };

describe("local model copy check", () => {
  it("accepts a complete copy at the pinned revision", () => {
    const m = readLocalManifest(fakeModelRoot());
    expect(m).toMatchObject({ repo: ARCTIC.repo, revision: ARCTIC.revision, dtype: "int8", dims: 768 });
  });

  it("refuses an empty folder, another revision, a missing file, a wrong size, a changed hash and a broken manifest", () => {
    expect(readLocalManifest(mkdtempSync(join(tmpdir(), "wisentry-embed-none-")))).toBeUndefined();
    expect(readLocalManifest(fakeModelRoot({ over: { revision: "main" } }))).toBeUndefined();
    expect(readLocalManifest(fakeModelRoot({ skip: "onnx/model_int8.onnx" }))).toBeUndefined();
    expect(readLocalManifest(fakeModelRoot({ badSize: "tokenizer.json" }))).toBeUndefined();
    const root = fakeModelRoot();
    const m = readLocalManifest(root)!;
    expect(readLocalManifest(fakeModelRoot({ over: { files: { ...m.files, "onnx/model_int8.onnx": { bytes: 310_916_060, sha256: "a".repeat(64) } } } }))).toBeUndefined();
    expect(readLocalManifest(fakeModelRoot({ over: { extra: 1 } }))).toBeUndefined();
  });

  it("the root is LOCAL_EMBED_MODEL_DIR, else .models under the working directory", () => {
    expect(localModelRoot({ LOCAL_EMBED_MODEL_DIR: "/models" })).toBe("/models");
    expect(localModelRoot({})).toBe(join(process.cwd(), ".models"));
  });
});

describe("local embedder", () => {
  it("names its own space: the arctic model, pinned weights, 768 dims", () => {
    const e = localEmbedder("/nowhere", { load: fakeLoader() });
    expect(e.space).toEqual(localSpace());
    expect(e.space).toMatchObject({ model: ARCTIC.repo, dims: 768, version: `int8@${ARCTIC.revision.slice(0, 12)}` });
    expect(sameSpace(e.space, FAKE_SPACE)).toBe(false);
  });

  it("loads the model on first use, once, from the given root", async () => {
    const load = fakeLoader();
    const e = localEmbedder("/models", { load });
    expect(load.loads).toEqual([]);
    await e(["a"], "document");
    await e(["b"], "query");
    expect(load.loads).toEqual(["/models"]);
  });

  it("prefixes queries only, as the model card says", async () => {
    const load = fakeLoader();
    const e = localEmbedder("/models", { load });
    await e(["price is too high"], "document");
    await e(["price"], "query");
    expect(load.calls).toEqual([["price is too high"], ["query: price"]]);
  });

  it("runs big inputs in small batches and returns one 768-wide vector per text, in order", async () => {
    const load = fakeLoader();
    const e = localEmbedder("/models", { load });
    const texts = Array.from({ length: 40 }, (_, i) => `t${i}`);
    const vs = await e(texts, "document");
    expect(load.calls.map((c) => c.length)).toEqual([16, 16, 8]);
    expect(vs).toHaveLength(40);
    expect(vs.every((v) => v.length === 768)).toBe(true);
    expect(vs[3]).toEqual((await e(["t3"], "document"))[0]);
  });

  it("refuses a model that returns the wrong size", async () => {
    const e = localEmbedder("/models", { load: fakeLoader(1024) });
    await expect(e(["a"], "document")).rejects.toThrow(/dimension 1024 does not match 768/);
  });

  it("a failed load names the failure, not the text, and the next call retries", async () => {
    const load = fakeLoader(); load.fail = 1;
    const e = localEmbedder("/models", { load });
    const err = await e(["my secret idea"], "document").catch((x: Error) => x);
    expect((err as Error).message).toBe("local embedder failed to load (TypeError)");
    expect((err as Error).message).not.toContain("secret");
    expect(await e(["my secret idea"], "document")).toHaveLength(1);
    expect(load.loads).toHaveLength(2);
  });
});

describe("free mode picks the local embedder", () => {
  it("with a checked copy: on, in the local space", () => {
    const load = fakeLoader();
    const c = embedderFromEnv({ ...FREE, LOCAL_EMBED_MODEL_DIR: fakeModelRoot() }, { local: (root) => localEmbedder(root, { load }) });
    expect(c.embedStatus).toBe("on");
    expect(c.embedder?.space).toEqual(localSpace());
    expect(c.embedSpace).toEqual(localSpace());
    expect(load.loads).toEqual([]); // built, not loaded: boot never reads the weights
  });

  it("without one: off_no_local_model, and the space it would write so readers still filter", () => {
    const c = embedderFromEnv({ ...FREE, LOCAL_EMBED_MODEL_DIR: mkdtempSync(join(tmpdir(), "wisentry-embed-none-")) });
    expect(c).toEqual({ embedStatus: "off_no_local_model", embedSpace: localSpace() });
  });
});

describe("two embedders never meet in one query", () => {
  it("rows stored by the Bedrock-sized embedder are invisible to local queries, and re-embedded into the local space", async () => {
    const ledger = memoryLedgerStore();
    const [a, b] = await seedLedger(ledger, "p1", [{ text: "too expensive for what it does" }, { text: "cancel was easy" }]);
    const old = fakeEmbedder(); // FAKE_SPACE, 1024 wide
    await embedPending(ledger, old);
    const local = localEmbedder("/models", { load: fakeLoader() });
    const [q] = await local(["expensive"], "query");
    expect(await ledger.nearest("p1", q!, 5, local.space)).toEqual([]);
    expect(await ledger.searchEvidence("p1", { vector: q, space: local.space, k: 5 })).toEqual([]);
    expect((await ledger.pendingEmbeddings(10, "p1", local.space)).map((r) => r.id).sort()).toEqual([a!.id, b!.id].sort());
    // A 768 query against the old space is refused, not compared.
    await expect(ledger.nearest("p1", q!, 5, old.space)).rejects.toThrow(/dimension 768 does not match 1024/);

    expect(await embedPending(ledger, local)).toEqual({ embedded: 2 });
    expect((await ledger.nearest("p1", q!, 5, local.space)).map((r) => r.id).sort()).toEqual([a!.id, b!.id].sort());
    expect(await ledger.getVectors("p1", [a!.id], old.space)).toEqual(new Map()); // one vector per row: the old one is gone
    expect(await ledger.pendingEmbeddings(10, "p1", old.space)).toHaveLength(2); // switching back re-embeds, never mixes
  });
});
