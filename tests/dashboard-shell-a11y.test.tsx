import { cleanup, render, screen } from "@testing-library/react";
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

function renderShell() {
  render(
    <DashboardShell>
      <h1>Board</h1>
    </DashboardShell>,
  );
}

describe("dashboard shell accessibility", () => {
  it("has a skip link whose target is the focusable main area", () => {
    renderShell();
    const link = screen.getByRole("link", { name: "Skip to content" });
    expect(link.getAttribute("href")).toBe("#dashboard-main");
    const target = document.getElementById("dashboard-main");
    expect(target).toBeTruthy();
    expect(target?.getAttribute("tabindex")).toBe("-1");
    expect(screen.getByRole("main")).toBe(target);
  });

  it("shows the Sample pill at 12px or larger", () => {
    renderShell();
    const pill = screen.getByText("Sample");
    expect(pill.className).toContain("text-xs");
    expect(pill.className).not.toContain("text-[10px]");
  });
});
