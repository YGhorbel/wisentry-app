import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { PerformanceTab } from "@/components/dashboard/seo-section";
import { SEO_DEVICES, SEO_TRAFFIC_SERIES } from "@/lib/dashboard/seo-data";

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(cleanup);

function srText(container: HTMLElement, id: string) {
  return container.querySelector(`[data-testid="${id}"]`)?.textContent ?? "";
}

describe("SEO chart text alternatives", () => {
  it("states first and last points of Clicks & impressions in sr-only text", () => {
    const { container } = render(<PerformanceTab />);
    const el = container.querySelector('[data-testid="traffic-chart-text"]');
    expect(el?.className).toContain("sr-only");
    const text = srText(container, "traffic-chart-text");
    const first = SEO_TRAFFIC_SERIES[0];
    const last = SEO_TRAFFIC_SERIES[SEO_TRAFFIC_SERIES.length - 1];
    for (const p of [first, last]) {
      expect(text).toContain(p.date);
      expect(text).toContain(p.clicks.toLocaleString());
      expect(text).toContain(p.impressions.toLocaleString());
    }
  });

  it("lists clicks per device in sr-only text", () => {
    const { container } = render(<PerformanceTab />);
    const el = container.querySelector('[data-testid="device-chart-text"]');
    expect(el?.className).toContain("sr-only");
    const text = srText(container, "device-chart-text");
    for (const d of SEO_DEVICES) {
      expect(text).toContain(d.device);
      expect(text).toContain(d.clicks.toLocaleString());
    }
  });
});
