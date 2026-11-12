import { readFileSync } from "node:fs";
import { z } from "zod";

/** One labelled answer of the judge evaluation. Synthetic text about fictional brands; labels drafted by the assistant, overridable by the founder in `yourLabels`. */
const Verdict = z.enum(["positive", "neutral", "negative", "mixed", "other_meaning", "other_company", "no_info"]);
const Label = z.object({ verdict: Verdict, hint: z.string().min(1).max(300).optional() }).strict();
const Entity = z.object({ name: z.string().min(1).max(120), aliases: z.array(z.string().max(80)).default([]), domains: z.array(z.string().max(120)).default([]) }).strict();

const Row = z.object({
  id: z.string().min(1).max(40),
  block: z.enum(["base", "hard"]),
  case: z.string().min(1).max(40),
  lang: z.string().min(2).max(10),
  brand: Entity,
  competitors: z.array(Entity).max(5),
  text: z.string().min(1).max(20_000),
  labels: z.record(z.string(), Label),
  yourLabels: z.record(z.string(), Label).optional(),
}).strict().superRefine((r, ctx) => {
  const names = [r.brand.name, ...r.competitors.map((c) => c.name)];
  const got = Object.keys(r.labels);
  if (got.length !== names.length || !names.every((n) => got.includes(n))) ctx.addIssue({ code: "custom", message: "labels must cover exactly the tracked entities" });
  for (const k of Object.keys(r.yourLabels ?? {})) if (!names.includes(k)) ctx.addIssue({ code: "custom", message: `yourLabels names an untracked entity: ${k}` });
});
export type SetRow = z.infer<typeof Row>;
export type SetLabel = z.infer<typeof Label>;

export function parseSet(jsonl: string): SetRow[] {
  return jsonl.split("\n").map((l) => l.trim()).filter(Boolean).map((l, i) => {
    const r = Row.safeParse(JSON.parse(l));
    if (!r.success) throw new Error(`judge set line ${i + 1}: ${r.error.issues.map((x) => x.message).join("; ")}`);
    return r.data;
  });
}
export const loadSet = (path: string): SetRow[] => parseSet(readFileSync(path, "utf8"));
/** The founder's labels win where given. */
export const effectiveLabels = (r: SetRow): Record<string, SetLabel> => ({ ...r.labels, ...(r.yourLabels ?? {}) });
