import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SectionFrame } from "@/components/dashboard/section-frame";
import { DashboardShell } from "@/components/dashboard/shell";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/shadcn/tooltip";

const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => nav,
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

afterEach(() => {
  cleanup();
  nav.replace.mockClear();
});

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

const SEO_TABS = ["Search Performance", "Keywords", "Pages", "Technical SEO", "AI access", "Backlinks"];

function renderSeoTabs() {
  render(
    <SectionFrame section="seo" showFilterBar={false}>
      {({ tab }) => <p>Panel for {tab}</p>}
    </SectionFrame>,
  );
  return screen.getAllByRole("tab");
}

async function key(el: Element, k: string) {
  await act(async () => {
    fireEvent.keyDown(el, { key: k });
  });
}

describe("section tabs keyboard behaviour (issue #246 B8)", () => {
  it("is a tablist whose selected tab alone has aria-selected and the roving tabindex", () => {
    const tabs = renderSeoTabs();
    expect(screen.getByRole("tablist")).toBeTruthy();
    expect(tabs.map((t) => t.textContent)).toEqual(SEO_TABS);
    expect(tabs.map((t) => t.getAttribute("aria-selected"))).toEqual(["true", "false", "false", "false", "false", "false"]);
    expect(tabs.map((t) => t.getAttribute("tabindex"))).toEqual(["0", "-1", "-1", "-1", "-1", "-1"]);
  });

  it("moves focus with Left and Right, wraps at the ends, and the tabindex follows focus", async () => {
    const tabs = renderSeoTabs();
    tabs[0].focus();
    await key(tabs[0], "ArrowRight");
    expect(document.activeElement).toBe(tabs[1]);
    expect(tabs[1].getAttribute("tabindex")).toBe("0");
    expect(tabs[0].getAttribute("tabindex")).toBe("-1");
    await key(tabs[1], "ArrowLeft");
    expect(document.activeElement).toBe(tabs[0]);
    await key(tabs[0], "ArrowLeft");
    expect(document.activeElement).toBe(tabs[5]);
  });

  it("jumps to the last tab on End and the first on Home", async () => {
    const tabs = renderSeoTabs();
    tabs[0].focus();
    await key(tabs[0], "End");
    expect(document.activeElement).toBe(tabs[5]);
    await key(tabs[5], "Home");
    expect(document.activeElement).toBe(tabs[0]);
  });

  it("selects the focused tab on activation and writes it to ?tab=", async () => {
    const tabs = renderSeoTabs();
    tabs[0].focus();
    await key(tabs[0], "ArrowRight");
    await act(async () => {
      fireEvent.click(tabs[1]);
    });
    expect(nav.replace).toHaveBeenCalledWith("/dashboard?tab=keywords", { scroll: false });
  });

  it("puts the section content in a tabpanel labelled by the selected tab", () => {
    const tabs = renderSeoTabs();
    const panel = screen.getByRole("tabpanel");
    expect(tabs[0].getAttribute("aria-controls")).toBe(panel.id);
    expect(panel.getAttribute("aria-labelledby")).toBe(tabs[0].id);
    expect(within(panel).getByText("Panel for performance")).toBeTruthy();
  });
});

describe("app shell tooltip delay (issue #246 B8, A10)", () => {
  it("waits 300ms after the pointer arrives before a tooltip opens", async () => {
    vi.useFakeTimers();
    try {
      render(
        <DashboardShell>
          <h1>Board</h1>
          <Tooltip>
            <TooltipTrigger>Hover me</TooltipTrigger>
            <TooltipContent>Tip text</TooltipContent>
          </Tooltip>
        </DashboardShell>,
      );
      const trigger = screen.getByRole("button", { name: "Hover me" });
      await act(async () => {
        fireEvent.pointerEnter(trigger, { pointerType: "mouse" });
        fireEvent.mouseEnter(trigger);
        fireEvent.mouseMove(trigger);
      });
      await act(async () => {
        vi.advanceTimersByTime(250);
      });
      expect(screen.queryByText("Tip text")).toBeNull();
      await act(async () => {
        vi.advanceTimersByTime(100);
      });
      expect(screen.queryByText("Tip text")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
