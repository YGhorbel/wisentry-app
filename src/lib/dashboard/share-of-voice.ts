/**
 * Share of voice adapted from Elmo (`computeShareOfVoice`, donut "Others"
 * bucketing). Mentions share one unit (runs that named the company) so shares
 * are directly comparable. Shares stay unrounded; each view rounds once.
 */

import { PROMPTS, companyColor, snapshot, type ModelFilter, type RangeDays } from "./data";

export const OTHERS_COLOR = "#cbd5e1";

export type ShareEntry = {
  name: string;
  domain: string;
  isBrand: boolean;
  mentions: number;
  share: number;
  prompts: number;
};

export type ShareSlice = {
  name: string;
  value: number;
  color: string;
  emphasis: boolean;
};

const ENABLED_PROMPTS = PROMPTS.filter((prompt) => prompt.enabled).length;

export function shareOfVoiceEntries(range: RangeDays, model: ModelFilter) {
  const data = snapshot(range, model);
  const rows = data.companies.map((company) => ({
    name: company.name,
    domain: company.domain,
    isBrand: company.isBrand,
    mentions: Math.round(company.totals.share * data.totalRuns),
    prompts: Math.min(ENABLED_PROMPTS, Math.max(1, Math.round(company.totals.visibility * ENABLED_PROMPTS))),
  }));
  const total = rows.reduce((sum, row) => sum + row.mentions, 0);
  const entries: ShareEntry[] = rows
    .map((row) => ({ ...row, share: total === 0 ? 0 : row.mentions / total }))
    .sort((a, b) => b.mentions - a.mentions || a.name.localeCompare(b.name));
  return { entries, total, data };
}

/** Brand plus the top competitors; the long tail collapses into "Others". */
export function shareSlices(entries: ShareEntry[], topN = 4): ShareSlice[] {
  const slices: ShareSlice[] = [];
  let shown = 0;
  let others = 0;
  for (const entry of entries) {
    if (entry.mentions <= 0) continue;
    if (entry.isBrand || shown < topN) {
      slices.push({ name: entry.name, value: entry.mentions, color: companyColor(entry.name), emphasis: entry.isBrand });
      if (!entry.isBrand) shown++;
    } else {
      others += entry.mentions;
    }
  }
  if (others > 0) slices.push({ name: "Others", value: others, color: OTHERS_COLOR, emphasis: false });
  return slices;
}
