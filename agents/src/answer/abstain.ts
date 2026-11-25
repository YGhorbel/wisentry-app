import { z } from "zod";
import { WITHHELD, type SearchResult } from "../insights/search";
import type { EmbedSpace } from "../ledger/space";
import { matchSimFromEnv } from "../monitor/themes";
import type { AbstainReason } from "./schema";

/**
 * When the chat answer abstains before any model call. k = 3 rows at or over the floor is a starting point, NOT measured:
 * a query-to-passage cosine usually runs lower than the passage-to-passage one MATCH_SIM was measured on, so measure per embed space before real users.
 */
export const ABSTAIN_DEFAULTS = { k: 3 } as const;

const Sim = z.string().trim().regex(/^\d*\.?\d+$/).transform(Number).pipe(z.number().gt(0).lt(1));
const Opts = z.strictObject({ k: z.number().int().min(1).max(50), minSim: z.number().gt(0).lt(1) });

/** ANSWER_MIN_SIM when set (a plain number strictly between 0 and 1, else this throws); unset or blank falls back to matchSimFromEnv(env, space). */
export function abstainMinSim(env: Record<string, string | undefined> = process.env, space?: EmbedSpace): number {
  const raw = env.ANSWER_MIN_SIM;
  if (!raw?.trim()) return matchSimFromEnv(env, space);
  const r = Sim.safeParse(raw);
  if (!r.success) throw new Error("ANSWER_MIN_SIM must be a number between 0 and 1 (exclusive)");
  return r.data;
}

/**
 * Pure. A search with no embedder gives no_embedder; any other search that did not run on meaning (a refused or failed embed, or filters only)
 * gives not_semantic; fewer than k scored, readable rows at or over the floor gives too_few_rows. A withheld quote never counts.
 */
export function shouldAbstain(r: SearchResult, o: { k: number; minSim: number }): AbstainReason | null {
  const { k, minSim } = Opts.parse(o);
  if (r.note === "no_embedder") return "no_embedder";
  if (!r.semantic) return "not_semantic";
  const strong = r.items.filter((i) => i.quote !== WITHHELD && i.score !== undefined && i.score >= minSim).length;
  return strong < k ? "too_few_rows" : null;
}
