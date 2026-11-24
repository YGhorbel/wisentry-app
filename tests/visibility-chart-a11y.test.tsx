import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { VisibilityChart } from "@/components/dashboard/visibility-chart";
import type { VisibilitySeries } from "@/lib/dashboard/visibility";

const fit = vi.hoisted(() => ({ current: null as null | { density: string; isShort: boolean } }));
vi.mock("@/components/dashboard/widget-fit", () => ({
  useOptionalWidgetFit: () => fit.current,
}));

beforeAll(() => {
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
});

afterEach(() => {
  cleanup();
  fit.current = null;
});

const dates = ["2026-11-01", "2026-11-02", "2026-11-03"];
const series: VisibilitySeries[] = [
  { id: "acme", name: "Acme", color: "#111", isBrand: true, values: [10, 40, 25] },
  { id: "rival", name: "Rival", color: "#222", isBrand: false, values: [60, 55, 70] },
];

describe("VisibilityChart text alternative", () => {
  it("lists each series with its latest value and range", () => {
    render(<VisibilityChart dates={dates} series={series} />);
    const summary = screen.getByRole("list", { name: "Visibility by series" });
    expect(summary.className).toContain("sr-only");
    const items = summary.querySelectorAll("li");
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toBe("Acme: latest 25%, range 10% to 40%");
    expect(items[1].textContent).toBe("Rival: latest 70%, range 55% to 70%");
  });

  it("renders the summary in compact mode, where the legend is hidden", () => {
    fit.current = { density: "xs", isShort: false };
    render(<VisibilityChart dates={dates} series={series} />);
    expect(screen.queryByRole("toolbar", { name: "Chart series" })).toBeNull();
    expect(screen.getByRole("list", { name: "Visibility by series" }).querySelectorAll("li")).toHaveLength(2);
  });

  it("does not print Infinity or undefined for a series with no values", () => {
    const empty: VisibilitySeries[] = [{ id: "new", name: "Newco", color: "#333", isBrand: false, values: [] }];
    render(<VisibilityChart dates={[]} series={empty} />);
    const text = screen.getByRole("list", { name: "Visibility by series" }).textContent ?? "";
    expect(text).not.toMatch(/Infinity|undefined|NaN/);
    expect(text).toBe("Newco: no data yet");
  });
});
