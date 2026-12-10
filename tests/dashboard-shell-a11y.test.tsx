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
    expect(link.getAttribute("href")).toBe("#app-main");
    const target = document.getElementById("app-main");
    expect(target).toBeTruthy();
    expect(target?.getAttribute("tabindex")).toBe("-1");
    expect(screen.getByRole("main")).toBe(target);
  });

  it("shows the Sample data badge in the header at 12px or larger", () => {
    renderShell();
    const badge = within(screen.getByRole("banner")).getByText("Sample data");
    const sized = badge.closest("[class*='text-']") as HTMLElement;
    expect(sized.className).not.toMatch(/text-\[(9|10|11)px\]/);
  });
});
