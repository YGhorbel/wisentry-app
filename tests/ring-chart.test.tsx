import { render } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { RingChart, type RingSlice } from "@/components/dashboard/ring-chart";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const slices: RingSlice[] = [
  { name: "Search", value: 50, color: "#111", emphasis: true },
  { name: "Social", value: 30, color: "#222", emphasis: false },
  { name: "Email", value: 20, color: "#333", emphasis: false },
];

describe("RingChart text alternative", () => {
  it("lists every segment as name: percent in an sr-only list", () => {
    const { container } = render(<RingChart slices={slices} center="3" maxLegendRows={0} />);
    const list = container.querySelector("ul.sr-only");
    expect(list).not.toBeNull();
    const items = Array.from(list!.querySelectorAll("li")).map((li) => li.textContent);
    expect(items).toEqual(["Search: 50%", "Social: 30%", "Email: 20%"]);
  });

  it("hides the visual chart from assistive tech", () => {
    const { container } = render(<RingChart slices={slices} center="3" />);
    const hidden = container.querySelector("[aria-hidden='true']");
    expect(hidden).not.toBeNull();
    expect(hidden!.getAttribute("data-slot")).toBe("chart");
    expect(container.querySelector("ul.sr-only")!.closest("[aria-hidden='true']")).toBeNull();
  });
});
