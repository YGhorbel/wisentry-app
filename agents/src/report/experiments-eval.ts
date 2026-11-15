import { wilson } from "../listener/stats";

/**
 * Bar maths for the brick 10 live eval (04 item 104). Pure: the script feeds it counts and scores, this decides pass or fail, so the bars can be unit tested
 * and are fixed before any real run. The brick 7 bars stay in the script.
 */
export type ExperimentReportRow = { forced: boolean; experiments: number; fewerGap: boolean; duplicate: boolean };
export type ExperimentBarsInput = {
  reports: ExperimentReportRow[];
  shape: { shipped: number; failed: number };
  basis: { judged: number; supported: number; unsupported: number };
  fit: number[];
};

export const MIN_THREE_SHARE = 0.8;
export const MAX_BASIS_UNSUPPORTED = 0.05;
export const MIN_FIT_MEDIAN = 4;
export const MAX_LOW_FIT_SHARE = 0.1;

const median = (a: number[]): number | null => (a.length ? [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) / 2)] : null);

export function experimentBars(i: ExperimentBarsInput) {
  const open = i.reports.filter((r) => !r.forced);
  const three = open.filter((r) => r.experiments === 3).length;
  const fewer = i.reports.filter((r) => r.experiments >= 1 && r.experiments < 3);
  const med = median(i.fit);
  const low = i.fit.filter((s) => s <= 2).length;
  return {
    shape: { shipped: i.shape.shipped, failed: i.shape.failed, pass: i.shape.shipped > 0 && i.shape.failed === 0 },
    count: {
      nonForcedReports: open.length, withThree: three, fewerWithoutGap: fewer.filter((r) => !r.fewerGap).length,
      pass: open.length > 0 && three >= Math.ceil(MIN_THREE_SHARE * open.length) && fewer.every((r) => r.fewerGap),
    },
    basis: {
      judged: i.basis.judged, supported: i.basis.supported, unsupported: i.basis.unsupported,
      unsupportedRate: i.basis.judged ? +(i.basis.unsupported / i.basis.judged).toFixed(3) : null, wilson95: wilson(i.basis.unsupported, i.basis.judged),
      pass: i.basis.judged > 0 && i.basis.unsupported / i.basis.judged <= MAX_BASIS_UNSUPPORTED,
    },
    fit: { scored: i.fit.length, median: med, scoredTwoOrLower: low, pass: med !== null && med >= MIN_FIT_MEDIAN && low / i.fit.length <= MAX_LOW_FIT_SHARE },
    distinct: { reportsWithDuplicate: i.reports.filter((r) => r.duplicate).length, pass: i.reports.length > 0 && i.reports.every((r) => !r.duplicate) },
  };
}

/** True when two experiments of one report share a channel and the same basis claims. */
export const hasDuplicate = (list: Array<{ channel: string; hypothesis: { basis: { claimIds: string[] } } }>): boolean => {
  const seen = new Set<string>();
  for (const e of list) {
    const k = `${e.channel}|${[...e.hypothesis.basis.claimIds].sort().join(",")}`;
    if (seen.has(k)) return true;
    seen.add(k);
  }
  return false;
};
