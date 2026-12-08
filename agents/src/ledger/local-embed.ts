import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import type { Embedder } from "./embed";
import { checkVector, parseSpace, sameSpace, type EmbedSpace } from "./space";

/**
 * The local embedder for free mode: Snowflake arctic-embed-m-v2.0, int8 ONNX, 768 dims, run in process by transformers.js (onnxruntime-node).
 * No network at run time: the files are downloaded once (scripts/download-embedder.ts, or the image build) and loaded from a local folder,
 * with remote loading switched off. No cost, and no text leaves the container.
 */
export const ARCTIC = {
  repo: "Snowflake/snowflake-arctic-embed-m-v2.0",
  revision: "95c2741480856aa9666782eb4afe11959938017f",
  dtype: "int8",
  dims: 768,
  /** The model card's query prefix; documents get none. */
  queryPrefix: "query: ",
  /** Pinned files, sizes and sha256 at `revision`. The download checks each one; the boot check reads sizes only. */
  files: {
    "config.json": undefined,
    "tokenizer.json": { bytes: 17_083_009, sha256: "f1cc44ad7faaeec47241864835473fd5403f2da94673f3f764a77ebcb0a803ec" },
    "tokenizer_config.json": undefined,
    "special_tokens_map.json": undefined,
    "onnx/model_int8.onnx": { bytes: 310_916_060, sha256: "03d923bb1850ebdccb068e2f3abd8aa43fe81c50d07d037ef103fe3d0fb78e3b" },
  } as Pins,
} as const;

/** Files of a copy, each with its pinned size and sha256, or undefined where only presence is pinned (the hash is recorded at download). */
export type Pins = Record<string, { bytes: number; sha256: string } | undefined>;

/** The manifest the download writes next to the files. It is the only sign that a complete, checked copy is there. */
export const MANIFEST_FILE = "wisentry-embedder.json";
const Sha = z.string().regex(/^[0-9a-f]{64}$/);
export const LocalManifestSchema = z.object({
  repo: z.literal(ARCTIC.repo),
  revision: z.literal(ARCTIC.revision),
  dtype: z.literal(ARCTIC.dtype),
  dims: z.literal(ARCTIC.dims),
  files: z.record(z.string().min(1).max(200), z.object({ bytes: z.number().int().positive(), sha256: Sha })),
  downloadedAt: z.string().datetime(),
}).strict();
export type LocalManifest = z.infer<typeof LocalManifestSchema>;

/** The space the local embedder writes. The version pins the weights (dtype and revision), so a model update is a new space. */
export const localSpace = (): EmbedSpace => ({ model: ARCTIC.repo, version: `${ARCTIC.dtype}@${ARCTIC.revision.slice(0, 12)}`, dims: ARCTIC.dims });
/** True for vectors of the local embedder (any other space keeps the Bedrock-calibrated settings). */
export const isLocalSpace = (s: EmbedSpace | undefined): boolean => !!s && sameSpace(s, localSpace());

/**
 * The local embedder's similarity thresholds: `matchSim` (a new item joins a monitor theme, LOCAL_EMBED_MATCH_SIM) and `minSim` (two items are
 * neighbours when clustering, LOCAL_EMBED_MIN_SIM). The defaults copy the Cohere Embed v4 values (monitor 0.75, clusterer 0.60): they are NOT
 * measured for arctic-embed-m-v2.0. Calibrate them on its vectors before relying on themes or clusters in free mode.
 */
export const LOCAL_SIM_DEFAULTS = { matchSim: 0.75, minSim: 0.6 } as const;
const SIM_SETTINGS = { matchSim: "LOCAL_EMBED_MATCH_SIM", minSim: "LOCAL_EMBED_MIN_SIM" } as const;
const Sim = z.string().trim().regex(/^\d*\.?\d+$/).transform(Number).pipe(z.number().gt(0).lt(1));

/** Reads one threshold. Unset or blank means the default; any other value must be a plain number strictly between 0 and 1, or this throws. */
export function localSimSetting(key: keyof typeof SIM_SETTINGS, env: Record<string, string | undefined> = process.env): number {
  const name = SIM_SETTINGS[key];
  const raw = env[name];
  if (!raw?.trim()) return LOCAL_SIM_DEFAULTS[key];
  const r = Sim.safeParse(raw);
  if (!r.success) throw new Error(`${name} must be a number between 0 and 1 (exclusive)`);
  return r.data;
}
/** Reads both thresholds (the boot check): see `localSimSetting`. */
export function localSimFromEnv(env: Record<string, string | undefined> = process.env): { matchSim: number; minSim: number } {
  return { matchSim: localSimSetting("matchSim", env), minSim: localSimSetting("minSim", env) };
}

/** Root folder of local models (transformers.js `localModelPath`): LOCAL_EMBED_MODEL_DIR, else `.models` under the working directory. */
export const localModelRoot = (env: Record<string, string | undefined> = process.env): string =>
  resolve(env.LOCAL_EMBED_MODEL_DIR?.trim() || join(process.cwd(), ".models"));
/** The model's own folder: `<root>/<repo>`, the layout transformers.js reads with remote loading off. */
export const localModelDir = (root: string): string => join(root, ...ARCTIC.repo.split("/"));

/**
 * The manifest of a complete local copy, or undefined: no manifest, an invalid one, another revision, or a listed file missing or of another
 * size. Synchronous and cheap (sizes, not hashes): it runs once at boot. Never throws.
 */
export function readLocalManifest(root: string, pins: Pins = ARCTIC.files): LocalManifest | undefined {
  const dir = localModelDir(root);
  try {
    const path = join(dir, MANIFEST_FILE);
    if (!existsSync(path)) return undefined;
    const m = LocalManifestSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
    if (!m.success) return undefined;
    for (const [name, pin] of Object.entries(pins)) {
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
/** Loads the model from `root`. Injected in tests (a fake); the default imports transformers.js on first use only. */
export type LoadExtractor = (root: string) => Promise<Extractor>;

/** transformers.js with remote loading off: files come from `root` only, and nothing is fetched or cached elsewhere. */
export const loadTransformersExtractor: LoadExtractor = async (root) => {
  const t = await import("@huggingface/transformers");
  t.env.allowRemoteModels = false;
  t.env.allowLocalModels = true;
  t.env.localModelPath = root.endsWith("/") ? root : `${root}/`;
  t.env.useFSCache = false;
  const pipe = await t.pipeline("feature-extraction", ARCTIC.repo, { dtype: ARCTIC.dtype, local_files_only: true });
  return async (texts) => {
    const out = await pipe(texts, { pooling: "cls", normalize: true });
    return out.tolist() as number[][];
  };
};

/** Texts per model call: padding to the longest text of a batch, so small batches bound memory. */
const SUB_BATCH = 16;

/**
 * The local embedder. The model loads on the first call, not at boot; a failed load is retried on the next call. Calls run one at a time
 * (the model uses every core already). Errors name the failure, never the text.
 */
export function localEmbedder(root: string, opts: { load?: LoadExtractor } = {}): Embedder {
  const space = localSpace();
  const load = opts.load ?? loadTransformersExtractor;
  let loading: Promise<Extractor> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  const extractor = (): Promise<Extractor> => {
    loading ??= load(root).catch((e: unknown) => {
      loading = undefined;
      throw new Error(`local embedder failed to load (${e instanceof Error ? e.name : "unknown"})`);
    });
    return loading;
  };
  const run = async (texts: string[], purpose: "document" | "query"): Promise<number[][]> => {
    const ex = await extractor();
    const input = purpose === "query" ? texts.map((t) => `${ARCTIC.queryPrefix}${t}`) : texts;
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
