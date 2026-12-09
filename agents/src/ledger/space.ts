import { z } from "zod";
import { EMBED_DIM, embedModelId } from "../models";

/**
 * Which embedder made a vector: model id, version and size. Vectors from two spaces are never compared: every read of a vector names its
 * space and sees only rows stored in it, and a row stored in another space counts as not embedded (a mode switch re-embeds it).
 * Postgres keeps one column per size, each with its own HNSW index: `embedding` (1024, Bedrock, D12) and `embedding_768` (the local embedder).
 */
export const STORED_DIMS = [EMBED_DIM, 768] as const;
export type StoredDims = (typeof STORED_DIMS)[number];

export const EmbedSpaceSchema = z.object({
  model: z.string().trim().min(1).max(200),
  version: z.string().trim().min(1).max(100),
  dims: z.union([z.literal(EMBED_DIM), z.literal(768)]),
}).strict();
export type EmbedSpace = z.infer<typeof EmbedSpaceSchema>;

/** The version label of the Bedrock embedder: Cohere Embed v4 with D12's options (1024 outputs, document/query input types, truncate END). */
export const BEDROCK_EMBED_VERSION = "bedrock-d12";

/** The space the Bedrock embedder writes. The model id comes from EMBED_MODEL, as the embedder's does. */
export const bedrockSpace = (env: Record<string, string | undefined> = process.env): EmbedSpace =>
  ({ model: embedModelId(env), version: BEDROCK_EMBED_VERSION, dims: EMBED_DIM });

export const sameSpace = (a: EmbedSpace, b: EmbedSpace): boolean => a.model === b.model && a.version === b.version && a.dims === b.dims;
export const spaceKey = (s: EmbedSpace): string => `${s.model}@${s.version}/${s.dims}`;

/** Parses a space at a boundary (an embedder, a query): an unknown size or an empty name throws. */
export const parseSpace = (s: EmbedSpace): EmbedSpace => EmbedSpaceSchema.parse(s);

/** A vector must have its space's size and finite values. */
export function checkVector(v: number[], space: EmbedSpace): void {
  if (v.length !== space.dims) throw new Error(`embedding dimension ${v.length} does not match ${space.dims}`);
  if (!v.every(Number.isFinite)) throw new Error("embedding has a non-finite value");
}

/** The Postgres column that holds vectors of this size. Only these two names are ever put in SQL. */
export const vectorColumn = (dims: StoredDims): "embedding" | "embedding_768" => (dims === 768 ? "embedding_768" : "embedding");
