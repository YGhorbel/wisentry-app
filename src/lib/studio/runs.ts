/**
 * Studio runs (UI7): row schema, formatters and labelled SAMPLE rows.
 * No run-list route exists upstream yet, so nothing here is read from a server.
 * A row holds ids, counts and fixed labels only, never text from a post or a founder.
 */
import { z } from "zod";

const isoDate = z.iso.datetime();
export const RunStepSchema = z.strictObject({ name: z.string().min(1).max(40), ms: z.number().int().min(0) });
export const RunRowSchema = z.strictObject({
  id: z.string().min(1).max(200),
  startedAt: isoDate,
  what: z.string().min(1).max(120),
  sources: z.number().int().min(0),
  costUsd: z.number().min(0),
  durationMs: z.number().int().min(0),
  status: z.enum(["ok", "failed"]),
  failure: z.string().max(80).optional(),
  steps: z.array(RunStepSchema).max(12),
});
export type RunRow = z.infer<typeof RunRowSchema>;
export const RunListSchema = z.strictObject({ rows: z.array(RunRowSchema), spendUsd: z.number().min(0), capUsd: z.number().min(0) });
export type RunList = z.infer<typeof RunListSchema>;

export const formatRunCost = (usd: number): string => `$${usd.toFixed(2)}`;
export function formatRunSeconds(ms: number): string {
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`;
}
export const runFooterLine = (r: Pick<RunRow, "sources" | "costUsd" | "durationMs">): string =>
  `${r.sources} ${r.sources === 1 ? "source" : "sources"}, ${formatRunCost(r.costUsd)}, ${formatRunSeconds(r.durationMs)}`;

/** Illustrative rows: the counts, costs and times are invented, not a claim about a real run. */
export const SAMPLE_RUNS: RunList & { sample: true } = {
  sample: true,
  spendUsd: 3.2,
  capUsd: 20,
  rows: [
    {
      id: "run_sample_1", startedAt: "2026-11-18T06:00:00.000Z", what: "[SAMPLE] Weekly monitor", sources: 31, costUsd: 0.41, durationMs: 128_000, status: "ok",
      steps: [{ name: "Search", ms: 22_000 }, { name: "Fetch", ms: 61_000 }, { name: "Verify", ms: 30_000 }, { name: "Write", ms: 15_000 }],
    },
    {
      id: "run_sample_2", startedAt: "2026-11-18T07:05:00.000Z", what: "[SAMPLE] Playground: churn", sources: 6, costUsd: 0.04, durationMs: 41_000, status: "ok",
      steps: [{ name: "Search", ms: 6_000 }, { name: "Fetch", ms: 17_000 }, { name: "Verify", ms: 11_000 }, { name: "Write", ms: 7_000 }],
    },
    {
      id: "run_sample_3", startedAt: "2026-11-16T09:00:00.000Z", what: "[SAMPLE] Visibility sweep", sources: 0, costUsd: 0, durationMs: 3_000, status: "failed",
      failure: "provider credit", steps: [{ name: "Search", ms: 3_000 }],
    },
  ],
};
