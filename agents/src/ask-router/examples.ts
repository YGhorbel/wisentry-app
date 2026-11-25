import { z } from "zod";
import committed from "../../fixtures/router/examples.json";
import type { Embedder } from "../ledger/embed";
import { checkVector, parseSpace, type EmbedSpace } from "../ledger/space";
import { ROUTE_IDS, type RouteId } from "./keywords";

/**
 * Founder chat step 6, stage 2: labelled example asks (synthetic, written for the router, no founder text). The eval's asks and
 * paraphrases are separate files and never repeat an example (tests/eval-router.test.ts checks that).
 */
export const LabelledExampleSchema = z.strictObject({ text: z.string().trim().min(1).max(500), widgetId: z.enum(ROUTE_IDS) });
export type LabelledExample = z.infer<typeof LabelledExampleSchema>;

export const parseExamples = (raw: unknown): LabelledExample[] => z.array(LabelledExampleSchema).min(1).parse(raw);
export const committedExamples = (): LabelledExample[] => parseExamples(committed);

/** The examples' vectors in one embedding space. A query from another space is never compared with them. */
export type ExampleIndex = { space: EmbedSpace; items: { widgetId: RouteId; vector: number[] }[] };

/** Embeds the examples as documents, in one call. Throws on a vector of the wrong size (a broken embedder is not an index). */
export async function buildIndex(examples: LabelledExample[], embed: Embedder): Promise<ExampleIndex> {
  const space = parseSpace(embed.space);
  const vectors = await embed(examples.map((e) => e.text), "document");
  if (vectors.length !== examples.length) throw new Error(`embedder returned ${vectors.length} vectors for ${examples.length} examples`);
  vectors.forEach((vec) => checkVector(vec, space));
  return { space, items: examples.map((e, i) => ({ widgetId: e.widgetId, vector: vectors[i] })) };
}
