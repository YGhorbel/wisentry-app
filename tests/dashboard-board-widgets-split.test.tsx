import { cleanup, render } from "@testing-library/react";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));

import { BoardWidget } from "@/components/dashboard/board-widgets";
import { DashboardShell } from "@/components/dashboard/shell";
import { WIDGET_IDS } from "@/lib/dashboard/widget-registry";

const DIR = join(__dirname, "..", "src", "components", "dashboard");

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

describe("board widgets split", () => {
  it.each(WIDGET_IDS)("BoardWidget still renders the sample %s widget", (id) => {
    const { container } = render(<DashboardShell sample><BoardWidget id={id} /></DashboardShell>);
    expect(container.textContent ?? "").not.toBe("");
  });

  it("keeps every board widget file under 500 lines", () => {
    const files = readdirSync(DIR).filter((f) => f.startsWith("board-widgets") && f.endsWith(".tsx"));
    expect(files.length).toBeGreaterThan(1);
    for (const f of files) expect(readFileSync(join(DIR, f), "utf8").split("\n").length, f).toBeLessThan(500);
  });
});
