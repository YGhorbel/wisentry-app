import { describe, expect, it } from "vitest";
import { experimentBars, hasDuplicate, type ExperimentBarsInput } from "../src/report/experiments-eval";

const row = (experiments: number, over: Partial<ExperimentBarsInput["reports"][number]> = {}) => ({ forced: false, experiments, fewerGap: experiments < 3, duplicate: false, ...over });
const base = (): ExperimentBarsInput => ({
  reports: [...Array.from({ length: 10 }, () => row(3)), ...Array.from({ length: 5 }, () => row(0, { forced: true }))],
  shape: { shipped: 30, failed: 0 }, basis: { judged: 30, supported: 29, unsupported: 1 }, fit: [5, 4, 4, 5, 3, 4, 4, 5, 4, 4],
});

describe("experimentBars", () => {
  it("passes a clean run", () => {
    const b = experimentBars(base());
    expect(Object.values(b).every((x) => x.pass)).toBe(true);
  });
  it("shape: one failed re-check fails the bar", () => expect(experimentBars({ ...base(), shape: { shipped: 30, failed: 1 } }).shape.pass).toBe(false));
  it("count: 8 of 10 non-forced reports with three is enough, 7 is not; a report with one or two needs the named gap", () => {
    const mk = (threes: number, gap = true): ExperimentBarsInput => ({ ...base(), reports: [...Array.from({ length: 10 }, (_, i) => (i < threes ? row(3) : row(2, { fewerGap: gap }))), row(0, { forced: true })] });
    expect(experimentBars(mk(8)).count.pass).toBe(true);
    expect(experimentBars(mk(7)).count.pass).toBe(false);
    expect(experimentBars(mk(8, false)).count).toMatchObject({ pass: false, fewerWithoutGap: 2 });
  });
  it("basis: at most 5% unsupported, with the Wilson interval shown", () => {
    expect(experimentBars({ ...base(), basis: { judged: 40, supported: 38, unsupported: 2 } }).basis.pass).toBe(true);
    const b = experimentBars({ ...base(), basis: { judged: 40, supported: 37, unsupported: 3 } }).basis;
    expect(b.pass).toBe(false); expect(b.wilson95).toBeTruthy();
    expect(experimentBars({ ...base(), basis: { judged: 0, supported: 0, unsupported: 0 } }).basis.pass).toBe(false);
  });
  it("fit: median at least 4 and at most 10% scored two or lower", () => {
    expect(experimentBars({ ...base(), fit: [3, 3, 3, 4, 4] }).fit.pass).toBe(false);
    expect(experimentBars({ ...base(), fit: [4, 4, 4, 4, 4, 4, 4, 4, 4, 2] }).fit.pass).toBe(true);
    expect(experimentBars({ ...base(), fit: [4, 4, 4, 4, 4, 4, 4, 4, 2, 2] }).fit.pass).toBe(false);
    expect(experimentBars({ ...base(), fit: [] }).fit.pass).toBe(false);
  });
  it("distinct: any report with a duplicate fails", () => {
    expect(experimentBars({ ...base(), reports: [row(3, { duplicate: true })] }).distinct.pass).toBe(false);
  });
  it("hasDuplicate compares channel and basis claims, not order", () => {
    const e = (channel: string, ids: string[]) => ({ channel, hypothesis: { basis: { claimIds: ids } } });
    expect(hasDuplicate([e("email", ["a", "b"]), e("email", ["b", "a"])])).toBe(true);
    expect(hasDuplicate([e("email", ["a"]), e("content", ["a"]), e("email", ["b"])])).toBe(false);
  });
});
