import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import type { Embedder } from "./embed";
import { checkVector, parseSpace, sameSpace, type EmbedSpace, type StoredDims } from "./space";

type Env = Record<string, string | undefined>;

/** Files of a copy, each with its pinned size and sha256, or undefined where only presence is pinned (the hash is recorded at download). */
export type Pins = Record<string, { bytes: number; sha256: string } | undefined>;

/**
 * One local embedder (free mode), run in process by transformers.js (onnxruntime-node). No network at run time: the files are downloaded
 * once (scripts/download-embedder.ts, or the image build) and loaded from a local folder, with remote loading switched off. No cost, and no
 * text leaves the container. LOCAL_EMBED_MODEL picks one (`localEmbedSpec`); each is its own space, so switching re-embeds, never mixes.
 */
export type LocalEmbedSpec = {
  key: string;
  repo: string;
  /** A commit, never a branch: the download and the space version are pinned to it. */
  revision: string;
  dtype: "int8" | "q8";
  dims: StoredDims;
  /** Last-token pooling reads the last position, so its batches must be left-padded. */
  pooling: "cls" | "last_token";
  paddingSide: "right" | "left";
  /** Prepended to queries only; documents get none. */
  queryPrefix: string;
  /** Pinned files, sizes and sha256 at `revision`. The download checks each one; the boot check reads sizes only. Empty: not pinned yet. */
  files: Pins;
  /** null: not calibrated. Both LOCAL_EMBED_* sim settings must then be set, or boot fails. */
  sims: { matchSim: number; minSim: number } | null;
};

/**
 * Arctic's similarity thresholds: `matchSim` (a new item joins a monitor theme, LOCAL_EMBED_MATCH_SIM) and `minSim` (two items are
 * neighbours when clustering, LOCAL_EMBED_MIN_SIM). The defaults copy the Cohere Embed v4 values (monitor 0.75, clusterer 0.60): they are NOT
 * measured for arctic-embed-m-v2.0. Calibrate them on its vectors before relying on themes or clusters in free mode.
 */
export const LOCAL_SIM_DEFAULTS = { matchSim: 0.75, minSim: 0.6 } as const;

/** The default: Snowflake arctic-embed-m-v2.0, int8 ONNX, 768 dims, CLS pooling. Its space must not change (AC8). */
export const ARCTIC = {
  key: "arctic",
  repo: "Snowflake/snowflake-arctic-embed-m-v2.0",
  revision: "95c2741480856aa9666782eb4afe11959938017f",
  dtype: "int8",
  dims: 768,
  pooling: "cls",
  paddingSide: "right",
  /** The model card's query prefix; documents get none. */
  queryPrefix: "query: ",
  files: {
    "config.json": undefined,
    "tokenizer.json": { bytes: 17_083_009, sha256: "f1cc44ad7faaeec47241864835473fd5403f2da94673f3f764a77ebcb0a803ec" },
    "tokenizer_config.json": undefined,
    "special_tokens_map.json": undefined,
    "onnx/model_int8.onnx": { bytes: 310_916_060, sha256: "03d923bb1850ebdccb068e2f3abd8aa43fe81c50d07d037ef103fe3d0fb78e3b" },
  } as Pins,
  sims: LOCAL_SIM_DEFAULTS,
} as const satisfies LocalEmbedSpec;

/** The retrieval instruction of Qwen3-Embedding queries. Not chosen yet (arch): while it is a placeholder, the qwen3 embedder refuses to build. */
export const QWEN3_TASK = "[PLACEHOLDER: retrieval instruction, set by arch]";
/**
 * Qwen3-Embedding-0.6B, q8 ONNX, 1024 dims, last-token pooling on left-padded batches. Not usable yet, on purpose: its files are not pinned
 * (no copy counts as complete and the download refuses), its task text is a placeholder, and it has no measured thresholds. Still to check at
 * the pinned revision: whether a space follows "Query:", and whether the ONNX tokenizer appends the end-of-text token last-token pooling needs.
 */
export const QWEN3_EMBED = {
  key: "qwen3",
  repo: "onnx-community/Qwen3-Embedding-0.6B-ONNX",
  revision: "c25a394dd583836952667c12f008335071b3f43d",
  dtype: "q8",
  dims: 1024,
  pooling: "last_token",
  paddingSide: "left",
  queryPrefix: `Instruct: ${QWEN3_TASK}\nQuery:`,
  files: {} as Pins,
  sims: null,
} as const satisfies LocalEmbedSpec;

export const LOCAL_EMBEDDERS = { arctic: ARCTIC, qwen3: QWEN3_EMBED } as const satisfies Record<string, LocalEmbedSpec>;
export type LocalEmbedKey = keyof typeof LOCAL_EMBEDDERS;
export const LOCAL_EMBED_MODEL_ENV = "LOCAL_EMBED_MODEL";
const KEYS = Object.keys(LOCAL_EMBEDDERS) as LocalEmbedKey[];
const KeySchema = z.enum(KEYS as [LocalEmbedKey, ...LocalEmbedKey[]]);

/** The chosen local embedder. Unset or blank: arctic. Anything else but a known key throws, naming the keys. */
export function localEmbedSpec(env: Env = process.env): LocalEmbedSpec {
  const raw = env[LOCAL_EMBED_MODEL_ENV]?.trim();
  if (!raw) return ARCTIC;
  const r = KeySchema.safeParse(raw);
  if (!r.success) throw new Error(`${LOCAL_EMBED_MODEL_ENV} must be one of ${KEYS.join(", ")}`);
  return LOCAL_EMBEDDERS[r.data];
}

/** The manifest the download writes next to the files. It is the only sign that a complete, checked copy is there. */
export const MANIFEST_FILE = "wisentry-embedder.json";
const Sha = z.string().regex(/^[0-9a-f]{64}$/);
/** The manifest of one spec: another model, revision, dtype or size does not parse. */
export const manifestSchemaFor = (spec: LocalEmbedSpec) => z.object({
  repo: z.literal(spec.repo),
  revision: z.literal(spec.revision),
  dtype: z.literal(spec.dtype),
  dims: z.literal(spec.dims),
  files: z.record(z.string().min(1).max(200), z.object({ bytes: z.number().int().positive(), sha256: Sha })),
  downloadedAt: z.string().datetime(),
}).strict();
export const LocalManifestSchema = manifestSchemaFor(ARCTIC);
export type LocalManifest = { repo: string; revision: string; dtype: LocalEmbedSpec["dtype"]; dims: StoredDims; files: Record<string, { bytes: number; sha256: string }>; downloadedAt: string };

/** The space a local embedder writes. The version pins the weights (dtype and revision), so a model update is a new space. */
export const localSpace = (spec: LocalEmbedSpec = ARCTIC): EmbedSpace => ({ model: spec.repo, version: `${spec.dtype}@${spec.revision.slice(0, 12)}`, dims: spec.dims });
/** The local embedder that writes `space`, or undefined (Bedrock, a test space, another revision). */
export const localSpecOf = (space: EmbedSpace | undefined): LocalEmbedSpec | undefined =>
  space ? Object.values(LOCAL_EMBEDDERS).find((s) => sameSpace(space, localSpace(s))) : undefined;
/** True for vectors of a local embedder (any other space keeps the Bedrock-calibrated settings). */
export const isLocalSpace = (s: EmbedSpace | undefined): boolean => !!localSpecOf(s);

const SIM_SETTINGS = { matchSim: "LOCAL_EMBED_MATCH_SIM", minSim: "LOCAL_EMBED_MIN_SIM" } as const;
const Sim = z.string().trim().regex(/^\d*\.?\d+$/).transform(Number).pipe(z.number().gt(0).lt(1));

/**
 * Reads one threshold for `spec`. Unset or blank means the spec's default; a spec with no measured default (sims null) then throws, so it
 * never borrows another model's value. Any set value must be a plain number strictly between 0 and 1, or this throws.
 */
export function localSimSetting(key: keyof typeof SIM_SETTINGS, env: Env = process.env, spec: LocalEmbedSpec = ARCTIC): number {
  const name = SIM_SETTINGS[key];
  const raw = env[name];
  if (!raw?.trim()) {
    if (!spec.sims) throw new Error(`${name} must be set for ${spec.key}; it has no measured default`);
    return spec.sims[key];
  }
  const r = Sim.safeParse(raw);
  if (!r.success) throw new Error(`${name} must be a number between 0 and 1 (exclusive)`);
  return r.data;
}
/** Reads both thresholds (the boot check): see `localSimSetting`. */
export function localSimFromEnv(env: Env = process.env, spec: LocalEmbedSpec = ARCTIC): { matchSim: number; minSim: number } {
  return { matchSim: localSimSetting("matchSim", env, spec), minSim: localSimSetting("minSim", env, spec) };
}

/** Root folder of local models (transformers.js `localModelPath`): LOCAL_EMBED_MODEL_DIR, else `.models` under the working directory. */
export const localModelRoot = (env: Env = process.env): string =>
  resolve(env.LOCAL_EMBED_MODEL_DIR?.trim() || join(process.cwd(), ".models"));
/** The model's own folder: `<root>/<repo>`, the layout transformers.js reads with remote loading off. */
export const localModelDir = (root: string, spec: LocalEmbedSpec = ARCTIC): string => join(root, ...spec.repo.split("/"));

/**
 * The manifest of a complete local copy, or undefined: no pins (a spec not pinned yet), no manifest, an invalid one, another revision, or a
 * listed file missing or of another size. Synchronous and cheap (sizes, not hashes): it runs once at boot. Never throws.
 */
export function readLocalManifest(root: string, pins?: Pins, spec: LocalEmbedSpec = ARCTIC): LocalManifest | undefined {
  const want = pins ?? spec.files;
  if (Object.keys(want).length === 0) return undefined;
  const dir = localModelDir(root, spec);
  try {
    const path = join(dir, MANIFEST_FILE);
    if (!existsSync(path)) return undefined;
    const m = manifestSchemaFor(spec).safeParse(JSON.parse(readFileSync(path, "utf8")));
    if (!m.success) return undefined;
    for (const [name, pin] of Object.entries(want)) {
      const got = m.data.files[name];
      if (!got || (pin && (got.bytes !== pin.bytes || got.sha256 !== pin.sha256))) return undefined;
      const f = join(dir, name);
      if (!existsSync(f) || statSync(f).size !== got.bytes) return undefined;
    }
    return m.data;
  } catch {
    return undefined;
  }
}

/** A loaded feature extractor: texts in, one pooled, normalised vector per text out. */
export type Extractor = (texts: string[]) => Promise<number[][]>;
/** Loads the model of `spec` from `root`. Injected in tests (a fake); the default imports transformers.js on first use only. */
export type LoadExtractor = (root: string, spec: LocalEmbedSpec) => Promise<Extractor>;

/** The part of transformers.js the loader uses (a fake in tests). */
type FeaturePipe = ((texts: string[], o: { pooling: LocalEmbedSpec["pooling"]; normalize: boolean }) => Promise<{ tolist(): unknown }>) & { tokenizer?: { padding_side?: string } };
export type TransformersLike = {
  env: Record<string, unknown>;
  pipeline: (task: "feature-extraction", model: string, o: { dtype: LocalEmbedSpec["dtype"]; local_files_only: boolean }) => Promise<FeaturePipe>;
};

/** transformers.js with remote loading off: files come from `root` only, and nothing is fetched or cached elsewhere. Pooling and padding follow the spec. */
export const makeTransformersLoader = (importer: () => Promise<TransformersLike>): LoadExtractor => async (root, spec) => {
  const t = await importer();
  t.env.allowRemoteModels = false;
  t.env.allowLocalModels = true;
  t.env.localModelPath = root.endsWith("/") ? root : `${root}/`;
  t.env.useFSCache = false;
  const pipe = await t.pipeline("feature-extraction", spec.repo, { dtype: spec.dtype, local_files_only: true });
  if (pipe.tokenizer) pipe.tokenizer.padding_side = spec.paddingSide;
  return async (texts) => {
    const out = await pipe(texts, { pooling: spec.pooling, normalize: true });
    return out.tolist() as number[][];
  };
};
export const loadTransformersExtractor: LoadExtractor = makeTransformersLoader(async () => (await import("@huggingface/transformers")) as unknown as TransformersLike);

/** Texts per model call: padding to the longest text of a batch, so small batches bound memory. */
const SUB_BATCH = 16;

/**
 * A local embedder (`spec`, default arctic). The model loads on the first call, not at boot; a failed load is retried on the next call. Calls
 * run one at a time (the model uses every core already). A placeholder query prefix fails here, at build. Errors name the failure, never the text.
 */
export function localEmbedder(root: string, opts: { load?: LoadExtractor; spec?: LocalEmbedSpec } = {}): Embedder {
  const spec = opts.spec ?? ARCTIC;
  if (spec.queryPrefix.includes("[PLACEHOLDER")) throw new Error(`${spec.key} query prefix is a placeholder; set its task text before embedding`);
  const space = localSpace(spec);
  const load = opts.load ?? loadTransformersExtractor;
  let loading: Promise<Extractor> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  const extractor = (): Promise<Extractor> => {
    loading ??= load(root, spec).catch((e: unknown) => {
      loading = undefined;
      throw new Error(`local embedder failed to load (${e instanceof Error ? e.name : "unknown"})`);
    });
    return loading;
  };
  const run = async (texts: string[], purpose: "document" | "query"): Promise<number[][]> => {
    const ex = await extractor();
    const input = purpose === "query" ? texts.map((t) => `${spec.queryPrefix}${t}`) : texts;
    const out: number[][] = [];
    for (let i = 0; i < input.length; i += SUB_BATCH) {
      const slice = input.slice(i, i + SUB_BATCH);
      const vs = await ex(slice);
      if (vs.length !== slice.length) throw new Error(`local embedder returned ${vs.length} vectors for ${slice.length} texts`);
      for (const v of vs) checkVector(v, space);
      out.push(...vs);
    }
    return out;
  };
  const fn = (texts: string[], purpose: "document" | "query"): Promise<number[][]> => {
    const r = queue.then(() => run(texts, purpose));
    queue = r.catch(() => undefined);
    return r;
  };
  // Plain assign, not embed.ts withSpace: embed.ts imports this module (no value cycle).
  return Object.assign(fn, { space: parseSpace(space) });
}
