import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

// recharts draws nothing in jsdom: stand the chart parts in with plain elements that expose each line's width.
vi.mock("recharts", () => ({
  LineChart: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  AreaChart: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Line: ({ dataKey, strokeWidth }: { dataKey: string; strokeWidth: number }) => (
    <i data-testid="line" data-key={dataKey} data-width={String(strokeWidth)} />
  ),
  Area: () => null,
  CartesianGrid: () => null,
  XAxis: () => null,
  YAxis: () => null,
}));
vi.mock("@/components/shadcn/chart", () => ({
  ChartContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ChartTooltip: () => null,
  ChartTooltipContent: () => null,
}));
vi.mock("@/components/dashboard/ring-chart", () => ({ RingChart: () => null }));
vi.mock("@/components/dashboard/shell", () => ({ useDashFilters: () => ({ model: "all", range: 30 }) }));

import { TrendChart } from "@/components/dashboard/chrome";
import { ShareView } from "@/components/dashboard/share-view";
import { shareOfVoiceEntries } from "@/lib/dashboard/share-of-voice";

afterEach(cleanup);

const widths = (container: HTMLElement) =>
  Object.fromEntries(
    [...container.querySelectorAll<HTMLElement>("[data-testid=line]")].map((line) => [line.dataset.key, line.dataset.width]),
  );

describe("trend chart brand line", () => {
  it("draws the thicker line for the series marked as the brand, whatever its name", () => {
    const { container } = render(
      <TrendChart
        dates={["2026-11-01", "2026-11-02"]}
        format={String}
        series={[
          { name: "Quokka Labs", color: "red", values: [1, 2], isBrand: true },
          { name: "Lumen", color: "blue", values: [2, 3], isBrand: false },
          { name: "Halo", color: "green", values: [3, 4] },
        ]}
      />,
    );
    expect(widths(container)).toEqual({ "Quokka Labs": "2.5", Lumen: "1.5", Halo: "1.5" });
  });

  it("Share of Voice trend keeps Lumen as the brand line in sample mode", () => {
    const { container } = render(<ShareView embedded={true} />);
    const lines = widths(container);
    expect(lines.Lumen).toBe("2.5");
    expect(Object.values(lines).filter((w) => w === "2.5")).toHaveLength(1);
  });

  it("Share of Voice trend draws the live brand's line thicker, not Lumen's", () => {
    const { entries, total, data } = shareOfVoiceEntries(30, "all");
    const rename = (name: string) => (name === "Lumen" ? "Quokka Labs" : name === "Halo" ? "Lumen" : name);
    const live = {
      share: { entries: entries.map((e) => ({ ...e, name: rename(e.name) })), total },
      snapshot: { ...data, companies: data.companies.map((c) => ({ ...c, name: rename(c.name) })) },
    };
    const { container } = render(<ShareView embedded={true} isSample={false} live={live} />);
    const lines = widths(container);
    expect(lines["Quokka Labs"]).toBe("2.5");
    expect(lines.Lumen).toBe("1.5");
  });
});
