import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { isValidElement, Suspense, type ReactElement } from "react";
import { SAMPLE_AI_ACCESS } from "@/lib/dashboard/gtm-data";
import type { AiAccessView, Sourced } from "@/lib/dashboard/source/types";

const loadSection = vi.fn();
vi.mock("@/server/dashboard/load", () => ({ loadSection: (...a: unknown[]) => loadSection(...a) }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/seo",
  useSearchParams: () => new URLSearchParams("tab=ai-access"),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

import SeoPage from "@/app/dashboard/seo/page";

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => { cleanup(); loadSection.mockReset(); });

/** The page is a Suspense whose child is an async server component: run it and render what it returns. */
async function renderPage() {
  const tree = SeoPage() as ReactElement<{ children: ReactElement }>;
  expect(tree.type).toBe(Suspense);
  const child = tree.props.children;
  expect(isValidElement(child)).toBe(true);
  const Loaded = child.type as (p: unknown) => Promise<ReactElement>;
  render(await Loaded(child.props));
}

const ok = (isSample: boolean, data: AiAccessView = SAMPLE_AI_ACCESS): Sourced<AiAccessView> => ({
  status: "ok", mode: isSample ? "sample" : "live", isSample, asOf: "2026-11-17T10:00:00Z", data,
});

describe("SEO page, AI access tab", () => {
  it("loads the aiAccess section and shows SAMPLE in sample mode", async () => {
    loadSection.mockResolvedValue(ok(true));
    await renderPage();
    expect(loadSection).toHaveBeenCalledWith("aiAccess");
    expect(screen.getByText("SAMPLE")).toBeTruthy();
  });

  it("shows live data with the live badge and no SAMPLE label", async () => {
    loadSection.mockResolvedValue(ok(false));
    await renderPage();
    expect(screen.queryByText("SAMPLE")).toBeNull();
    expect(screen.getByText(/^Live/)).toBeTruthy();
  });

  it("shows the empty state", async () => {
    loadSection.mockResolvedValue({ status: "empty", mode: "live", reason: "no_data" });
    await renderPage();
    expect(screen.getByText("No data yet")).toBeTruthy();
  });

  it("shows the error state, never sample numbers", async () => {
    loadSection.mockResolvedValue({ status: "error", mode: "live", code: "unavailable" });
    await renderPage();
    expect(screen.queryByText("SAMPLE")).toBeNull();
    expect(screen.getByText("This list is unavailable right now")).toBeTruthy();
  });
});
