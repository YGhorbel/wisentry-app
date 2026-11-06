import { z } from "zod";

/** observed = read off the page with a verified quote; inferred = model guess; missing; confirmed = the user said yes. */
export const STATUSES = ["observed", "inferred", "missing", "confirmed"] as const;
export type Status = (typeof STATUSES)[number];

function fieldWith<T extends z.ZodTypeAny, S extends readonly [string, ...string[]]>(statuses: S, value: T) {
  const shape = {
    status: z.enum(statuses),
    value: value.optional(),
    confidence: z.number().min(0).max(1).optional(),
    quote: z.string().optional(),
    // One line on why the model filled an inferred field ("from your pricing page"). Only the inference path may set it.
    basis: z.string().min(1).max(160).optional(),
  };
  // Extraction schemas (observed/missing only) never expose `basis` to the model.
  const obj = z.object(statuses.includes("inferred") ? shape : { ...shape, basis: z.never().optional() });
  return obj
    .superRefine((f, ctx) => {
      if (f.basis !== undefined && f.status !== "inferred") ctx.addIssue({ code: "custom", message: "basis is only for inferred fields" });
      const empty = f.value === undefined || (Array.isArray(f.value) && f.value.length === 0);
      if (f.status === "missing" && f.value !== undefined) ctx.addIssue({ code: "custom", message: "missing must not carry a value" });
      if (f.status !== "missing" && empty) ctx.addIssue({ code: "custom", message: `${f.status} needs a value` });
      if (f.status === "observed" && !f.quote?.trim()) ctx.addIssue({ code: "custom", message: "observed needs a quote" });
    });
}

const field = <T extends z.ZodTypeAny>(value: T) => fieldWith(STATUSES, value);
const text = field(z.string().min(1).max(500));
const list = field(z.array(z.string().min(1).max(120)).max(30));

export const BriefSchema = z.object({
  projectId: z.string().min(1),
  version: z.number().int().min(0),
  sourceUrl: z.string().url().optional(),
  fetchedAt: z.string().optional(),
  pageLanguage: z.string().optional(),
  createdBy: z.enum(["site", "user", "guide", "inference"]),
  product: text,
  oneLiner: text,
  audience: text,
  problem: text,
  competitors: list,
  targetCommunities: list,
  keywords: list,
  negativeKeywords: list,
  languages: list,
  countries: list,
  objective: text,
});
export type Brief = z.infer<typeof BriefSchema>;
export type Field<T> = { status: Status; value?: T; confidence?: number; quote?: string; basis?: string };

export const missing = (): { status: "missing" } => ({ status: "missing" });

export function emptyBrief(init: { projectId: string; sourceUrl?: string; createdBy: Brief["createdBy"] }): Brief {
  const m = { status: "missing" as const };
  return {
    projectId: init.projectId, version: 0, sourceUrl: init.sourceUrl, createdBy: init.createdBy,
    product: m, oneLiner: m, audience: m, problem: m, competitors: m, targetCommunities: m,
    keywords: m, negativeKeywords: m, languages: m, countries: m, objective: m,
  };
}

/** What the extraction agent may emit: only observed (with quote) or missing. Never confirmed or inferred. */
const extracted = <T extends z.ZodTypeAny>(value: T) => fieldWith(["observed", "missing"] as const, value);
export const ExtractionSchema = z.object({
  product: extracted(z.string().min(1).max(500)),
  oneLiner: extracted(z.string().min(1).max(500)),
  audience: extracted(z.string().min(1).max(500)),
  problem: extracted(z.string().min(1).max(500)),
  competitors: extracted(z.array(z.string().min(1).max(120)).max(30)),
  keywords: extracted(z.array(z.string().min(1).max(120)).max(30)),
  countries: extracted(z.array(z.string().min(1).max(120)).max(30)),
});
export type Extraction = z.infer<typeof ExtractionSchema>;
