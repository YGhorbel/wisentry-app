import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { embedMany } from "ai";
import { z } from "zod";
import { isFreeMode } from "../free-models";
import { EMBED_DIM, embedModelId } from "../models";
import { localEmbedSpec, localEmbedder, localModelRoot, localSimFromEnv, localSpace, readLocalManifest, type LocalEmbedSpec } from "./local-embed";
import { bedrockSpace, checkVector, parseSpace, type EmbedSpace } from "./space";
import type { LedgerStore } from "./store";

export type EmbedFn = (texts: string[], purpose: "document" | "query") => Promise<number[][]>;
/**
 * Embeds texts. `document` for stored evidence, `query` for searches (Cohere uses input types, the local model a query prefix).
 * `space` names the model, version and size of every vector it returns: stores keep it with each vector and never compare across spaces.
 */
export type Embedder = EmbedFn & { readonly space: EmbedSpace };

/** Attaches a space to a plain embedding function. The space is checked here, once. */
export function withSpace<F extends EmbedFn>(fn: F, space: EmbedSpace): F & { readonly space: EmbedSpace } {
  return Object.assign(fn, { space: parseSpace(space) });
}

type EmbedManyFn = typeof embedMany;
type EmbeddingModel = Parameters<EmbedManyFn>[0]["model"];

/** Wraps an AI SDK embedding model. Options are Bedrock's: Cohere Embed v4 input type and output size (D12). */
export function makeEmbedder(model: EmbeddingModel, embed: EmbedManyFn = embedMany, space: EmbedSpace = bedrockSpace()): Embedder {
  return withSpace(async (texts, purpose) => {
    const r = await embed({
      model,
      values: texts,
      maxRetries: 3,
      providerOptions: { amazonBedrock: { inputType: purpose === "document" ? "search_document" : "search_query", outputDimension: EMBED_DIM, truncate: "END" } },
    });
    return r.embeddings;
  }, space);
}

const has = (v: string | undefined): boolean => !!v?.trim();

/**
 * True when the environment names a credential source the provider chain can resolve: access key plus secret, a Bedrock bearer token, a
 * profile (AWS_PROFILE, SSO), a container role (ECS task role) or a web-identity token. It says "configured", not "valid": use
 * `awsCredentialsUsable` to find out whether the chain actually resolves. (`@ai-sdk/amazon-bedrock` alone reads only keys and a bearer token.)
 */
export function hasAwsCredentials(env: Record<string, string | undefined> = process.env): boolean {
  return (has(env.AWS_ACCESS_KEY_ID) && has(env.AWS_SECRET_ACCESS_KEY)) || has(env.AWS_BEARER_TOKEN_BEDROCK) || has(env.AWS_PROFILE)
    || has(env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI) || has(env.AWS_CONTAINER_CREDENTIALS_FULL_URI) || (has(env.AWS_WEB_IDENTITY_TOKEN_FILE) && has(env.AWS_ROLE_ARN));
}

/** Resolves the standard Node provider chain once. Never throws and never returns the credentials. */
export async function awsCredentialsUsable(env: Record<string, string | undefined> = process.env): Promise<boolean> {
  if (has(env.AWS_BEARER_TOKEN_BEDROCK)) return true;
  try { const c = await fromNodeProviderChain()(); return !!c.accessKeyId; } catch { return false; }
}

/**
 * Credentials come from the standard Node provider chain (environment keys, profiles and SSO, container and task roles), never from this repo.
 * A Bedrock bearer token, when set, is used as is. Region defaults to AWS_REGION, then us-east-1.
 */
export function bedrockEmbedder(env: Record<string, string | undefined> = process.env): Embedder {
  if (isFreeMode(env)) throw new Error("MODEL_PROVIDER_MODE=free: no Bedrock embedder is built in free mode (use embedderFromEnv)");
  const bedrock = createAmazonBedrock({ region: env.AWS_REGION?.trim() || "us-east-1", ...(has(env.AWS_BEARER_TOKEN_BEDROCK) ? {} : { credentialProvider: fromNodeProviderChain() }) });
  return makeEmbedder(bedrock.embedding(embedModelId(env)), embedMany, bedrockSpace(env));
}

/**
 * Whether a run has embeddings, and why not (A5). Runs report it in their result, so a run without semantic search or clustering is never
 * mistaken for one with it. `off` means no embedder was passed and nobody said why (tests, or wiring that predates A5).
 * `off_no_local_model`: free mode, but no checked copy of the local model is there (scripts/download-embedder.ts).
 */
export const EmbedStatusSchema = z.enum(["on", "off", "off_free_mode", "off_no_credentials", "off_no_local_model"]);
export type EmbedStatus = z.infer<typeof EmbedStatusSchema>;
/** `embedSpace` is the space the configured mode writes, also when its embedder is off (so readers still filter by it). */
export type EmbedChoice = { embedder?: Embedder; embedStatus: EmbedStatus; embedSpace?: EmbedSpace };

/**
 * The one place the server wiring picks its embedder. MODEL_PROVIDER_MODE=free never builds a Bedrock client, even with AWS credentials set:
 * it uses the local embedder (in process, no network, no cost) when a checked copy of the model is in LOCAL_EMBED_MODEL_DIR, otherwise the
 * run goes on without embeddings (filters only, exact-match monitor rules) and says `off_no_local_model`. Bedrock mode is unchanged: an
 * embedder when credentials are configured (`credentials`, default `hasAwsCredentials`), otherwise `off_no_credentials`.
 * (`off_free_mode` is kept for run results stored before the local embedder.)
 */
export function embedderFromEnv(
  env: Record<string, string | undefined> = process.env,
  opts: {
    credentials?: (env: Record<string, string | undefined>) => boolean;
    make?: (env: Record<string, string | undefined>) => Embedder;
    /** Builds the local embedder of `spec` from the model root (tests pass a fake loader through it). */
    local?: (root: string, spec: LocalEmbedSpec) => Embedder;
    /** Whether a checked copy of `spec` is under `root` (default: its manifest and file sizes). */
    hasCopy?: (root: string, spec: LocalEmbedSpec) => boolean;
  } = {},
): EmbedChoice {
  if (isFreeMode(env)) {
    const spec = localEmbedSpec(env); // LOCAL_EMBED_MODEL: an unknown key throws
    localSimFromEnv(env, spec); // a model with no measured thresholds needs both LOCAL_EMBED_* sims, even before its copy is there
    const root = localModelRoot(env);
    const has = (opts.hasCopy ?? ((r, s) => !!readLocalManifest(r, s.files, s)))(root, spec);
    if (!has) return { embedStatus: "off_no_local_model", embedSpace: localSpace(spec) };
    const embedder = (opts.local ?? ((r, s) => localEmbedder(r, { spec: s })))(root, spec);
    return { embedder, embedStatus: "on", embedSpace: embedder.space };
  }
  if (!(opts.credentials ?? hasAwsCredentials)(env)) return { embedStatus: "off_no_credentials", embedSpace: bedrockSpace(env) };
  const embedder = (opts.make ?? bedrockEmbedder)(env);
  return { embedder, embedStatus: "on", embedSpace: embedder.space };
}

/** The status a run reports: `on` only when an embedder is really there; otherwise the reason the wiring gave, or `off`. */
export const embedStatusOf = (deps: { embedder?: Embedder; embedStatus?: EmbedStatus }): EmbedStatus =>
  deps.embedder ? "on" : deps.embedStatus && deps.embedStatus !== "on" ? deps.embedStatus : "off";

/** The space of `fakeEmbedder()`: a test model at Bedrock's size. */
export const FAKE_SPACE: EmbedSpace = { model: "test/fake-embed", version: "1", dims: EMBED_DIM };

/** Deterministic vectors from the text, for tests, in `space` (default FAKE_SPACE). Records every call so tests can count them. */
export function fakeEmbedder(space: EmbedSpace = FAKE_SPACE): Embedder & { calls: string[][]; purposes: string[] } {
  const calls: string[][] = [];
  const purposes: string[] = [];
  const fn = withSpace(async (texts: string[], purpose: "document" | "query") => {
    calls.push(texts);
    purposes.push(purpose);
    return texts.map((t) => {
      let h = 2166136261;
      for (const ch of t) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
      return Array.from({ length: space.dims }, (_, i) => Math.sin(((h >>> 0) % 9973) * (i + 1)));
    });
  }, space);
  return Object.assign(fn, { calls, purposes });
}

/**
 * Embeds every evidence row that has no vector in the embedder's space (a row stored by another embedder is re-embedded, never mixed).
 * Rows are unique per (project, content hash), so a hash is embedded once per space; a finished row is never listed again. Rows are stored
 * with the embedder's space. A failed batch throws and leaves its rows pending; earlier batches stay saved.
 * Errors carry the error class and status only, never the text.
 */
export async function embedPending(store: LedgerStore, embedder: Embedder, opts: { batch?: number; limit?: number; projectId?: string } = {}): Promise<{ embedded: number }> {
  const batch = Math.max(1, Math.min(opts.batch ?? 96, 96));
  const space = embedder.space;
  const pending = await store.pendingEmbeddings(opts.limit ?? 1000, opts.projectId, space);
  let embedded = 0;
  for (let i = 0; i < pending.length; i += batch) {
    const slice = pending.slice(i, i + batch);
    let vectors: number[][];
    try {
      vectors = await embedder(slice.map((s) => s.text), "document");
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      throw new Error(`embedding batch failed (${e instanceof Error ? e.name : "unknown"}${status ? ` ${status}` : ""})`);
    }
    if (vectors.length !== slice.length) throw new Error(`embedder returned ${vectors.length} vectors for ${slice.length} texts`);
    for (const v of vectors) checkVector(v, space); // a wrong size is refused before anything of the batch is stored
    for (let j = 0; j < slice.length; j++) await store.setEmbedding(slice[j].projectId, slice[j].id, vectors[j], space);
    embedded += slice.length;
  }
  return { embedded };
}
