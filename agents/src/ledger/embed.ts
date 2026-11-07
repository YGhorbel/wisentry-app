import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { embedMany } from "ai";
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

/** Credentials come from the standard AWS environment variables (never from this repo). Region defaults to AWS_REGION, then us-east-1. */
export function bedrockEmbedder(env: Record<string, string | undefined> = process.env): Embedder {
  const bedrock = createAmazonBedrock({ region: env.AWS_REGION?.trim() || "us-east-1" });
  return makeEmbedder(bedrock.embedding(embedModelId(env)));
}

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
export async function embedPending(store: LedgerStore, embedder: Embedder, opts: { batch?: number; limit?: number; model: string }): Promise<{ embedded: number; skipped: number }> {
  const batch = Math.max(1, Math.min(opts.batch ?? 96, 96));
  const pending = await store.pendingEmbeddings(opts.limit ?? 1000);
  const seen = new Set<string>();
  const todo = pending.filter((p) => (seen.has(p.contentHash) ? false : (seen.add(p.contentHash), true)));
  let embedded = 0;
  for (let i = 0; i < todo.length; i += batch) {
    const slice = todo.slice(i, i + batch);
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
  return { embedded, skipped: pending.length - todo.length };
}
