/**
 * H22: spend for Studio Settings > Usage, read from the agents spend store through GET /api/studio/usage.
 * Numbers and ids only; days are UTC. Nothing here is a sample: with no data the view shows an empty state.
 */
import { z } from "zod";

const usd = z.number().finite().min(0).max(1_000_000);

export const SpendUsageSchema = z.strictObject({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  project: z.strictObject({ spentUsd: usd, capUsd: usd, raiseUsd: usd }),
  total: z.strictObject({ spentUsd: usd, capUsd: usd }),
  monthSpentUsd: usd,
  state: z.enum(["ok", "project_cap", "total_cap"]),
  /** Today's open day cap item. Answering it through POST /api/inbox/:id/decide is the raise path. */
  capItem: z.strictObject({
    id: z.string().regex(/^inb_[a-z0-9]{20}$/),
    actions: z.array(z.enum(["raise_limit", "wait"])).min(1).max(2),
  }).nullable(),
});
export type SpendUsage = z.infer<typeof SpendUsageSchema>;
export type SpendAction = "raise_limit" | "wait";

/** Dollars a project day raise adds (agents DAY_RAISE_USD, founder decision 2026-11-18). */
export const DAY_RAISE_USD = 1;

/** Per-run ceilings, founder decision 2026-11-18. Static: shown as set, not read from a server. */
export const RUN_CEILINGS_USD = [
  { kind: "report", label: "Report", usd: 0.75 },
  { kind: "enrich", label: "Enrich", usd: 0.25 },
  { kind: "brief", label: "Brief", usd: 0.1 },
  { kind: "onboarding", label: "Onboarding", usd: 0.05 },
] as const;

export const formatUsd = (n: number): string => `$${n.toFixed(2)}`;
