// #205 (A5, 2026-11-19): the founder allows live evals on free models for the alpha, within the caps. Every result from a free model
// must carry FREE_EVAL_LABEL wherever it goes: the stored file or row, the printed line, any view. Bedrock stays out while free mode is on.
import { z } from "zod";
import { isAllowedFreeModel, isFreeMode } from "../free-models";

type Env = Record<string, string | undefined>;

/** A model id such as `moonshotai.kimi-k2.5`. No spaces and no `@`, so neither text nor an email fits. history.ts re-exports it. */
export const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/;
/** Same test as isBedrockModel in bedrock-model.ts, kept here so this file pulls in no SDK. */
const isBedrockId = (id: string): boolean => id.startsWith("bedrock/");

export const FREE_EVAL_LABEL = "free model, not comparable to Bedrock";

/** True only for an allowlisted free id (Groq, OpenRouter `:free`, Gemini). Bedrock, paid, dead and local ids are not free. */
export function isFreeEvalModel(id: string): boolean {
  return !isBedrockId(id) && isAllowedFreeModel(id);
}

const ModelSchema = z.strictObject({ id: z.string().regex(MODEL_ID_RE), free: z.boolean() });

/** Which models a result ran on, whether each is free, and the label. A free result without the exact label does not parse. */
export const EvalProvenanceSchema = z
  .strictObject({ models: z.array(ModelSchema).max(8), free: z.boolean(), label: z.literal(FREE_EVAL_LABEL).nullable() })
  .refine((p) => p.free === p.models.some((m) => m.free), "free must match the models")
  .refine((p) => (p.free ? p.label === FREE_EVAL_LABEL : p.label === null), "a free result carries the label, a Bedrock one none");
export type EvalProvenance = z.infer<typeof EvalProvenanceSchema>;

export function evalProvenance(ids: readonly string[]): EvalProvenance {
  const models = [...new Set(ids)].map((id) => ({ id, free: isFreeEvalModel(id) }));
  const free = models.some((m) => m.free);
  return EvalProvenanceSchema.parse({ models, free, label: free ? FREE_EVAL_LABEL : null });
}

/** The line a script prints with its result. Starts with the label for a free run; throws if a free provenance lost it. */
export function provenanceLine(p: EvalProvenance): string {
  const v = EvalProvenanceSchema.parse(p);
  const ids = v.models.map((m) => `${m.id}${m.free ? " (free)" : ""}`).join(", ") || "none";
  return v.free ? `[${FREE_EVAL_LABEL}] models: ${ids}` : `models: ${ids}`;
}

/** Stamps a report before it is written: `label` at the top so nobody reads the numbers without it, and the full provenance. */
export function withProvenance<T extends object>(report: T, p: EvalProvenance): T & { label: string | null; provenance: EvalProvenance } {
  const v = EvalProvenanceSchema.parse(p);
  return Object.assign({ label: v.label }, report, { label: v.label, provenance: v });
}

/** Eval scripts call this before any model runs: in free mode a Bedrock id is refused, so no eval can reach Bedrock. */
export function assertNoBedrockInFreeMode(ids: readonly string[], env: Env = process.env): void {
  if (!isFreeMode(env)) return;
  const bedrock = ids.find(isBedrockId);
  if (bedrock) throw new Error(`MODEL_PROVIDER_MODE=free: eval refuses Bedrock model "${bedrock}"; set a free model or leave free mode`);
}

/** The start of every live eval script: refuse Bedrock in free mode, then return the provenance to stamp and the line to print. */
export function startEvalRun(ids: readonly string[], env: Env = process.env): { provenance: EvalProvenance; line: string } {
  assertNoBedrockInFreeMode(ids, env);
  const provenance = evalProvenance(ids);
  return { provenance, line: provenanceLine(provenance) };
}
