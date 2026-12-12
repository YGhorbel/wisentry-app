import { describe, expect, it } from "vitest";
import { axisNumber, yAxisWidth } from "@/lib/dashboard/axis";

describe("y-axis width (issue #246 B9: SEO labels were clipped, 4000 showed as 000)", () => {
  it("fits the widest tick label, rounded up to the next nice tick", () => {
    // 13,980 impressions: recharts may tick up to 20,000, six characters.
    expect(yAxisWidth([120, 13980])).toBe(6 * 8 + 12);
    // 9,800 can tick at 10,000: one more digit than the data itself.
    expect(yAxisWidth([9800])).toBe(6 * 8 + 12);
    expect(yAxisWidth([40, 950])).toBe(5 * 8 + 12);
  });

  it("is never narrower than the old 40px and copes with no data", () => {
    expect(yAxisWidth([])).toBe(40);
    expect(yAxisWidth([0, 3])).toBe(40);
  });

  it("uses the format the axis shows", () => {
    const pct = (n: number) => `${Math.round(n * 100)}%`;
    expect(yAxisWidth([0.42, 1], pct)).toBe(4 * 8 + 12);
  });

  it("formats axis numbers with thousands separators", () => {
    expect(axisNumber(4000)).toBe("4,000");
    expect(axisNumber(12)).toBe("12");
  });
});
