import type { Report } from "./schema";

/**
 * Live scorer switch (P08). A share of finished reports (LIVE_SCORER_RATE, default 0, to be turned on at step Z) writes one line of COUNTS: how many sections
 * were ready or failed, how many sentences each check dropped, the gaps by reason and the cost. The sentence judge and the other checks already run inside every
 * report; this line is what a dashboard or an alert reads. Never a sentence, claim or quote.
 */
export const liveRate = (env: Record<string, string | undefined> = process.env): number => {
  const n = Number(env.LIVE_SCORER_RATE);
  return env.LIVE_SCORER_RATE?.trim() && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
};
export const sampled = (rate: number, rand: () => number = Math.random): boolean => rate > 0 && rand() < rate;

export function reportScoreLine(r: Pick<Report, "id" | "status" | "sections" | "counts" | "costUsd">): Record<string, unknown> {
  const sections: Record<string, number> = {};
  for (const s of r.sections) sections[s.status] = (sections[s.status] ?? 0) + 1;
  const dropped: Record<string, number> = {}, gaps: Record<string, number> = {};
  for (const [k, v] of Object.entries(r.counts)) { if (k.startsWith("dropped.")) dropped[k.slice(8)] = v; else if (k.startsWith("gap.")) gaps[k.slice(4)] = v; }
  return { event: "report_score", reportId: r.id, status: r.status, sections, dropped, gaps, costUsd: r.costUsd };
}
