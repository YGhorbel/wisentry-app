import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DashboardShell } from "@/components/dashboard/shell";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

beforeAll(() => {
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

afterEach(cleanup);

describe("dashboard shell labels follow the source (A2)", () => {
  it("shows the Sample data badge and the sample project by default and when the source is sample", () => {
    for (const ui of [<DashboardShell key="d">x</DashboardShell>, <DashboardShell key="s" sample>x</DashboardShell>]) {
      render(ui);
      expect(within(screen.getByRole("banner")).getByText("Sample data")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Project: Sample" })).toBeTruthy();
      cleanup();
    }
  });
  it("drops every shell SAMPLE label when the source is live", () => {
    render(<DashboardShell sample={false}>x</DashboardShell>);
    expect(screen.queryByText(/sample/i)).toBeNull();
    expect(within(screen.getByRole("banner")).getByText("Live")).toBeTruthy();
  });
});
