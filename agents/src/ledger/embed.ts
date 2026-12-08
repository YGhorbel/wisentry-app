import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { embedMany } from "ai";
import { z } from "zod";
import { isFreeMode } from "../free-models";
import { EMBED_DIM, embedModelId } from "../models";
import type { LedgerStore } from "./store";

/** Embeds texts. `document` for stored evidence, `query` for searches (Cohere uses different input types). */
export type Embedder = (texts: string[], purpose: "document" | "query") => Promise<number[][]>;

type EmbedManyFn = typeof embedMany;
type EmbeddingModel = Parameters<EmbedManyFn>[0]["model"];

/** Wraps an AI SDK embedding model. Options are Bedrock's: Cohere Embed v4 input type and output size (D12). */
export function makeEmbedder(model: EmbeddingModel, embed: EmbedManyFn = embedMany): Embedder {
  return async (texts, purpose) => {
    const r = await embed({
      model,
      values: texts,
      maxRetries: 3,
      providerOptions: { amazonBedrock: { inputType: purpose === "document" ? "search_document" : "search_query", outputDimension: EMBED_DIM, truncate: "END" } },
    });
    return r.embeddings;
  };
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
  return makeEmbedder(bedrock.embedding(embedModelId(env)));
}

/**
 * Whether a run has embeddings, and why not (A5). Runs report it in their result, so a run without semantic search or clustering is never
 * mistaken for one with it. `off` means no embedder was passed and nobody said why (tests, or wiring that predates A5).
 */
export const EmbedStatusSchema = z.enum(["on", "off", "off_free_mode", "off_no_credentials"]);
export type EmbedStatus = z.infer<typeof EmbedStatusSchema>;
export type EmbedChoice = { embedder?: Embedder; embedStatus: EmbedStatus };

/**
 * The one place the server wiring picks its embedder. MODEL_PROVIDER_MODE=free never builds a Bedrock client, even with AWS credentials set:
 * the run goes on without embeddings (filters only, exact-match monitor rules) and says `off_free_mode`. Bedrock mode is unchanged: an
 * embedder when credentials are configured (`credentials`, default `hasAwsCredentials`), otherwise `off_no_credentials`.
 * TODO(founder, issue #203 A5): choose a free embedding provider for free mode (must give EMBED_DIM vectors and a provider whose terms the
 * prelaunch policy allows). Until it is chosen, free mode has no embedder; wire the pick here, behind isFreeMode.
 */
export function embedderFromEnv(
  env: Record<string, string | undefined> = process.env,
  opts: { credentials?: (env: Record<string, string | undefined>) => boolean; make?: (env: Record<string, string | undefined>) => Embedder } = {},
): EmbedChoice {
  if (isFreeMode(env)) return { embedStatus: "off_free_mode" };
  if (!(opts.credentials ?? hasAwsCredentials)(env)) return { embedStatus: "off_no_credentials" };
  return { embedder: (opts.make ?? bedrockEmbedder)(env), embedStatus: "on" };
}

/** The status a run reports: `on` only when an embedder is really there; otherwise the reason the wiring gave, or `off`. */
export const embedStatusOf = (deps: { embedder?: Embedder; embedStatus?: EmbedStatus }): EmbedStatus =>
  deps.embedder ? "on" : deps.embedStatus && deps.embedStatus !== "on" ? deps.embedStatus : "off";

/** Deterministic vectors from the text, for tests. Records every call so tests can count them. */
export function fakeEmbedder(): Embedder & { calls: string[][]; purposes: string[] } {
  const calls: string[][] = [];
  const purposes: string[] = [];
  const fn = (async (texts: string[], purpose: "document" | "query") => {
    calls.push(texts);
    purposes.push(purpose);
    return texts.map((t) => {
      let h = 2166136261;
      for (const ch of t) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
      return Array.from({ length: EMBED_DIM }, (_, i) => Math.sin(((h >>> 0) % 9973) * (i + 1)));
    });
  }) as Embedder & { calls: string[][]; purposes: string[] };
  fn.calls = calls;
  fn.purposes = purposes;
  return fn;
}

/**
 * Embeds every evidence row that has no vector yet. Rows are unique per (project, content hash), so a hash is embedded once;
 * a finished row is never listed again. A failed batch throws and leaves its rows pending; earlier batches stay saved.
 * Errors carry the error class and status only, never the text.
 */
export async function embedPending(store: LedgerStore, embedder: Embedder, opts: { batch?: number; limit?: number; model: string; projectId?: string }): Promise<{ embedded: number }> {
  const batch = Math.max(1, Math.min(opts.batch ?? 96, 96));
  const pending = await store.pendingEmbeddings(opts.limit ?? 1000, opts.projectId);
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
    for (let j = 0; j < slice.length; j++) await store.setEmbedding(slice[j].projectId, slice[j].id, vectors[j], opts.model);
    embedded += slice.length;
  }
  return { embedded };
}
