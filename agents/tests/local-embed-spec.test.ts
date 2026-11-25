// Step 10a (R6, AC8, AC9): the local embedder can be chosen. Arctic stays the default and its space is unchanged; Qwen3-Embedding is its own
// space and never borrows thresholds measured for another model. Fake loaders, fake transformers module and fake fetch: no model, no network.
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { minSimFromEnv } from "../src/insights/cluster";
import { embedderFromEnv } from "../src/ledger/embed";
import { downloadLocalModel, fileUrl } from "../src/ledger/local-download";
import {
  ARCTIC, LOCAL_EMBEDDERS, LOCAL_EMBED_MODEL_ENV, LocalManifestSchema, MANIFEST_FILE, QWEN3_EMBED, isLocalSpace, localEmbedSpec, localEmbedder,
  localModelDir, localSimFromEnv, localSimSetting, localSpace, localSpecOf, makeTransformersLoader, manifestSchemaFor, readLocalManifest,
  type LocalEmbedSpec,
} from "../src/ledger/local-embed";
import { bedrockSpace, type EmbedSpace } from "../src/ledger/space";
import { matchSimFromEnv } from "../src/monitor/themes";
import { fakeLoader, fakeModelRoot } from "./helpers/local-model";

const QWEN_SPACE: EmbedSpace = { model: "onnx-community/Qwen3-Embedding-0.6B-ONNX", version: "q8@c25a394dd583", dims: 1024 };
const QWEN_SIMS = { LOCAL_EMBED_MATCH_SIM: "0.7", LOCAL_EMBED_MIN_SIM: "0.5" };
/** QWEN3_EMBED with a real prefix and small fake pins, for the paths the placeholders block. */
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const QWEN_FIXTURE: LocalEmbedSpec = { ...QWEN3_EMBED, queryPrefix: "Instruct: test task\nQuery:", files: { "config.json": undefined, "onnx/model_quantized.onnx": { bytes: 7, sha256: sha("weights") } } };

describe("choosing the local embedder (AC8, AC9)", () => {
  it("unset or blank LOCAL_EMBED_MODEL is arctic, and arctic's space and manifest are exactly today's", () => {
    expect(LOCAL_EMBED_MODEL_ENV).toBe("LOCAL_EMBED_MODEL");
    expect(localEmbedSpec({})).toBe(ARCTIC);
    expect(localEmbedSpec({ LOCAL_EMBED_MODEL: "  " })).toBe(ARCTIC);
    expect(localEmbedSpec({ LOCAL_EMBED_MODEL: " arctic " })).toBe(ARCTIC);
    expect(localSpace()).toEqual({ model: "Snowflake/snowflake-arctic-embed-m-v2.0", version: "int8@95c274148085", dims: 768 });
    expect(localSpace(ARCTIC)).toEqual(localSpace());
    const manifest = JSON.parse(readFileSync(join(localModelDir(fakeModelRoot()), MANIFEST_FILE), "utf8"));
    expect(LocalManifestSchema.parse(manifest)).toEqual(manifest);
    expect(manifestSchemaFor(ARCTIC).parse(manifest)).toEqual(manifest);
    expect(ARCTIC).toMatchObject({ key: "arctic", pooling: "cls", paddingSide: "right", queryPrefix: "query: ", sims: { matchSim: 0.75, minSim: 0.6 } });
  });

  it("qwen3 is its own space, with a manifest of its own and its own folder", () => {
    const spec = localEmbedSpec({ LOCAL_EMBED_MODEL: "qwen3" });
    expect(spec).toBe(QWEN3_EMBED);
    expect(localSpace(spec)).toEqual(QWEN_SPACE);
    expect(spec).toMatchObject({ pooling: "last_token", paddingSide: "left", sims: null });
    expect(localModelDir("/m", spec)).toBe("/m/onnx-community/Qwen3-Embedding-0.6B-ONNX");
    const arcticManifest = JSON.parse(readFileSync(join(localModelDir(fakeModelRoot()), MANIFEST_FILE), "utf8"));
    expect(manifestSchemaFor(spec).safeParse(arcticManifest).success).toBe(false);
    expect(Object.keys(LOCAL_EMBEDDERS)).toEqual(["arctic", "qwen3"]);
  });

  it("an unknown LOCAL_EMBED_MODEL throws and names both keys", () => {
    for (const bad of ["qwen", "ARCTIC", "cohere", "arctic,qwen3"]) {
      expect(() => localEmbedSpec({ LOCAL_EMBED_MODEL: bad }), bad).toThrow("LOCAL_EMBED_MODEL must be one of arctic, qwen3");
    }
  });

  it("qwen3 has no measured thresholds: each one must be set, and boot fails until both are", () => {
    expect(() => localSimFromEnv({}, QWEN3_EMBED)).toThrow("LOCAL_EMBED_MATCH_SIM must be set for qwen3; it has no measured default");
    expect(() => localSimFromEnv({ LOCAL_EMBED_MATCH_SIM: "0.7" }, QWEN3_EMBED)).toThrow("LOCAL_EMBED_MIN_SIM must be set for qwen3; it has no measured default");
    expect(() => localSimSetting("minSim", { LOCAL_EMBED_MIN_SIM: " " }, QWEN3_EMBED)).toThrow(/LOCAL_EMBED_MIN_SIM must be set for qwen3/);
    expect(() => localSimFromEnv({ ...QWEN_SIMS, LOCAL_EMBED_MIN_SIM: "1.5" }, QWEN3_EMBED)).toThrow(/between 0 and 1/);
    expect(localSimFromEnv(QWEN_SIMS, QWEN3_EMBED)).toEqual({ matchSim: 0.7, minSim: 0.5 });
    expect(localSimFromEnv({})).toEqual({ matchSim: 0.75, minSim: 0.6 }); // arctic keeps its defaults

    const FREE = { MODEL_PROVIDER_MODE: "free", LOCAL_EMBED_MODEL: "qwen3", LOCAL_EMBED_MODEL_DIR: mkdtempSync(join(tmpdir(), "wisentry-qwen-none-")) };
    expect(() => embedderFromEnv(FREE)).toThrow(/LOCAL_EMBED_MATCH_SIM must be set for qwen3/);
    expect(() => embedderFromEnv({ ...FREE, LOCAL_EMBED_MATCH_SIM: "0.7" })).toThrow(/LOCAL_EMBED_MIN_SIM must be set for qwen3/);
    expect(embedderFromEnv({ ...FREE, ...QWEN_SIMS })).toEqual({ embedStatus: "off_no_local_model", embedSpace: QWEN_SPACE });
    expect(() => embedderFromEnv({ ...FREE, LOCAL_EMBED_MODEL: "nope" })).toThrow(/arctic, qwen3/);
  });

  it("free mode with a qwen3 copy builds the qwen3 embedder, passing the spec to the factory", () => {
    const root = mkdtempSync(join(tmpdir(), "wisentry-qwen-"));
    const seen: string[] = [];
    const c = embedderFromEnv({ MODEL_PROVIDER_MODE: "free", LOCAL_EMBED_MODEL: "qwen3", LOCAL_EMBED_MODEL_DIR: root, ...QWEN_SIMS }, {
      local: (r, spec) => { seen.push(spec.key); return localEmbedder(r, { load: fakeLoader(spec.dims), spec: QWEN_FIXTURE }); },
      hasCopy: () => true,
    });
    expect(seen).toEqual(["qwen3"]);
    expect(c).toMatchObject({ embedStatus: "on", embedSpace: QWEN_SPACE });
  });
});

describe("thresholds follow the space", () => {
  const env = { MONITOR_THEME_MATCH_SIM: "0.8", INSIGHT_CLUSTER_MIN_SIM: "0.65", ...QWEN_SIMS };
  it("a Qwen space reads LOCAL_EMBED_*, never the Cohere settings, and fails when they are unset", () => {
    expect(localSpecOf(QWEN_SPACE)).toBe(QWEN3_EMBED);
    expect(isLocalSpace(QWEN_SPACE)).toBe(true);
    expect(matchSimFromEnv(env, QWEN_SPACE)).toBe(0.7);
    expect(minSimFromEnv(env, QWEN_SPACE)).toBe(0.5);
    const cohereOnly = { MONITOR_THEME_MATCH_SIM: "0.8", INSIGHT_CLUSTER_MIN_SIM: "0.65" };
    expect(() => matchSimFromEnv(cohereOnly, QWEN_SPACE)).toThrow(/LOCAL_EMBED_MATCH_SIM must be set for qwen3/);
    expect(() => minSimFromEnv(cohereOnly, QWEN_SPACE)).toThrow(/LOCAL_EMBED_MIN_SIM must be set for qwen3/);
  });
  it("a Qwen space at another revision is not local, and a Cohere space still reads its own settings", () => {
    expect(localSpecOf({ ...QWEN_SPACE, version: "q8@000000000000" })).toBeUndefined();
    expect(localSpecOf(undefined)).toBeUndefined();
    expect(matchSimFromEnv(env, bedrockSpace({}))).toBe(0.8);
    expect(minSimFromEnv(env, bedrockSpace({}))).toBe(0.65);
    expect(localSpecOf(localSpace())).toBe(ARCTIC);
  });
});

/** A fake transformers module: records the settings, the pipeline arguments and each call's options. */
function fakeTransformers(dims: number) {
  const rec = { env: {} as Record<string, unknown>, pipeline: [] as unknown[][], calls: [] as Array<{ texts: string[]; opts: unknown }>, tokenizer: { padding_side: "right" } };
  const pipe = Object.assign(async (texts: string[], opts: unknown) => {
    rec.calls.push({ texts, opts });
    return { tolist: () => texts.map(() => Array.from({ length: dims }, (_, i) => (i === 0 ? 1 : 0))) };
  }, { tokenizer: rec.tokenizer });
  const mod = { env: rec.env, pipeline: async (...args: unknown[]) => { rec.pipeline.push(args); return pipe; } };
  return { rec, importer: async () => mod };
}

describe("the transformers loader follows the spec", () => {
  it("qwen3: last-token pooling on left-padded batches, the spec's dtype, local files only", async () => {
    const { rec, importer } = fakeTransformers(1024);
    const ex = await makeTransformersLoader(importer as never)("/models", QWEN_FIXTURE);
    await ex(["a", "bb"]);
    expect(rec.env).toMatchObject({ allowRemoteModels: false, allowLocalModels: true, localModelPath: "/models/", useFSCache: false });
    expect(rec.pipeline).toEqual([["feature-extraction", QWEN3_EMBED.repo, { dtype: "q8", local_files_only: true }]]);
    expect(rec.tokenizer.padding_side).toBe("left");
    expect(rec.calls[0]!.opts).toEqual({ pooling: "last_token", normalize: true });
  });
  it("arctic: cls pooling with right padding, as today", async () => {
    const { rec, importer } = fakeTransformers(768);
    const ex = await makeTransformersLoader(importer as never)("/models/", ARCTIC);
    await ex(["a"]);
    expect(rec.pipeline).toEqual([["feature-extraction", ARCTIC.repo, { dtype: "int8", local_files_only: true }]]);
    expect(rec.tokenizer.padding_side).toBe("right");
    expect(rec.calls[0]!.opts).toEqual({ pooling: "cls", normalize: true });
  });
  it("the query prefix and the space come from the spec; documents get no prefix", async () => {
    const load = fakeLoader(1024);
    const e = localEmbedder("/models", { load, spec: QWEN_FIXTURE });
    expect(e.space).toEqual(QWEN_SPACE);
    await e(["find this"], "query");
    await e(["a document"], "document");
    expect(load.calls).toEqual([["Instruct: test task\nQuery:find this"], ["a document"]]);
    await expect(localEmbedder("/models", { load: fakeLoader(768), spec: QWEN_FIXTURE })(["x"], "document")).rejects.toThrow(/dimension/);
  });
  it("the loader is given the spec", async () => {
    const specs: string[] = [];
    const inner = fakeLoader(1024);
    const e = localEmbedder("/models", { load: async (root, spec) => { specs.push(spec.key); return inner(root, spec); }, spec: QWEN_FIXTURE });
    await e(["x"], "document");
    expect(specs).toEqual(["qwen3"]);
  });
  it("a placeholder query prefix fails closed: the shipped qwen3 spec cannot embed until its task text is set", () => {
    expect(QWEN3_EMBED.queryPrefix).toContain("[PLACEHOLDER");
    expect(() => localEmbedder("/models", { load: fakeLoader(1024), spec: QWEN3_EMBED })).toThrow(/qwen3 query prefix is a placeholder/);
  });
});

describe("downloading a qwen3 copy", () => {
  it("fileUrl points at the pinned qwen3 revision, never a branch", () => {
    expect(fileUrl("onnx/model_quantized.onnx", QWEN3_EMBED)).toBe("https://huggingface.co/onnx-community/Qwen3-Embedding-0.6B-ONNX/resolve/c25a394dd583836952667c12f008335071b3f43d/onnx/model_quantized.onnx");
    expect(fileUrl("config.json")).toBe(`https://huggingface.co/${ARCTIC.repo}/resolve/${ARCTIC.revision}/config.json`);
  });

  const body: Record<string, string> = { "config.json": "{}", "onnx/model_quantized.onnx": "weights" };
  const fetchOf = (b: Record<string, string>) => (async (url: string | URL) => {
    const name = Object.keys(b).find((n) => String(url).endsWith(`/${n}`));
    return name ? new Response(b[name]) : new Response("nope", { status: 404 });
  }) as typeof fetch;

  it("a fixture spec downloads into its own folder with a manifest its schema accepts, and a copy is then found", async () => {
    const root = mkdtempSync(join(tmpdir(), "wisentry-qwen-dl-"));
    const m = await downloadLocalModel(root, { fetch: fetchOf(body), spec: QWEN_FIXTURE });
    expect(m).toMatchObject({ repo: QWEN3_EMBED.repo, revision: QWEN3_EMBED.revision, dtype: "q8", dims: 1024 });
    expect(manifestSchemaFor(QWEN_FIXTURE).parse(JSON.parse(readFileSync(join(localModelDir(root, QWEN_FIXTURE), MANIFEST_FILE), "utf8")))).toEqual(m);
    expect(readLocalManifest(root, QWEN_FIXTURE.files, QWEN_FIXTURE)).toEqual(m);
    expect(readLocalManifest(root)).toBeUndefined(); // an arctic lookup does not see it
  });

  it("a wrong sha256 fails and writes no manifest", async () => {
    const root = mkdtempSync(join(tmpdir(), "wisentry-qwen-dl-"));
    await expect(downloadLocalModel(root, { fetch: fetchOf({ ...body, "onnx/model_quantized.onnx": "tamperd" }), spec: QWEN_FIXTURE })).rejects.toThrow(/model_quantized\.onnx does not match its pin/);
    expect(readLocalManifest(root, QWEN_FIXTURE.files, QWEN_FIXTURE)).toBeUndefined();
  });

  it("the shipped qwen3 spec has no pins yet: the download refuses, and no copy ever counts as complete", async () => {
    expect(QWEN3_EMBED.files).toEqual({});
    await expect(downloadLocalModel(mkdtempSync(join(tmpdir(), "wisentry-qwen-dl-")), { fetch: fetchOf(body), spec: QWEN3_EMBED })).rejects.toThrow("qwen3 has no pinned files yet");
    expect(readLocalManifest(mkdtempSync(join(tmpdir(), "wisentry-qwen-none-")), QWEN3_EMBED.files, QWEN3_EMBED)).toBeUndefined();
  });
});
