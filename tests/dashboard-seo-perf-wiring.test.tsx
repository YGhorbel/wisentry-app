import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { isValidElement, Suspense, type ReactElement } from "react";
import * as seoData from "@/lib/dashboard/seo-data";
import type { SeoView, Sourced } from "@/lib/dashboard/source/types";

const loadSection = vi.fn();
vi.mock("@/server/dashboard/load", () => ({ loadSection: (...a: unknown[]) => loadSection(...a) }));
vi.mock("next/server", () => ({ connection: async () => {} }));
let tab = "";
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/seo",
  useSearchParams: () => new URLSearchParams(tab ? `tab=${tab}` : ""),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));

import SeoPage from "@/app/dashboard/seo/page";

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => { cleanup(); loadSection.mockReset(); tab = ""; });

async function renderPage(searchParams: Record<string, string> = {}) {
  const tree = SeoPage({ searchParams: Promise.resolve(searchParams) }) as ReactElement<{ children: ReactElement }>;
  expect(tree.type).toBe(Suspense);
  const child = tree.props.children;
  expect(isValidElement(child)).toBe(true);
  const Loaded = child.type as (p: unknown) => Promise<ReactElement>;
  render(await Loaded(child.props));
}

const view: SeoView = {
  summary: seoData.SEO_SUMMARY,
  traffic: seoData.SEO_TRAFFIC_SERIES,
  keywords: [{ ...seoData.SEO_KEYWORDS[0], keyword: "wired-keyword-xyz" }],
  pages: [{ ...seoData.SEO_PAGES[0], path: "/wired-page-xyz" }],
  technical: [{ ...seoData.SEO_TECHNICAL[0], title: "Wired issue xyz" }],
  backlinks: [{ ...seoData.SEO_BACKLINKS[0], domain: "wired-domain-xyz.example" }],
  devices: seoData.SEO_DEVICES,
  countries: seoData.SEO_COUNTRIES,
  crossChannel: seoData.CROSS_CHANNEL,
};
const ok = (isSample: boolean): Sourced<SeoView> => ({ status: "ok", mode: isSample ? "sample" : "live", isSample, asOf: "2026-11-17T10:00:00Z", data: view });
/** The aiAccess call resolves separately; route by section name. */
function mockSeo(seo: unknown) {
  loadSection.mockImplementation(async (s: string) => (s === "seo" ? seo : { status: "empty", mode: "live", reason: "no_data" }));
}

describe("SEO page, performance tabs wired to loadSection", () => {
  it("calls loadSection with seo and the range", async () => {
    mockSeo(ok(true));
    await renderPage();
    expect(loadSection).toHaveBeenCalledWith("seo", { range: 30 });
  });

  it("passes range 7 from the URL, and falls back to 30 on junk", async () => {
    mockSeo(ok(true));
    await renderPage({ range: "7" });
    expect(loadSection).toHaveBeenCalledWith("seo", { range: 7 });
    loadSection.mockClear();
    await renderPage({ range: "junk" });
    expect(loadSection).toHaveBeenCalledWith("seo", { range: 30 });
  });

  it("performance tab shows SAMPLE in sample mode", async () => {
    mockSeo(ok(true));
    await renderPage();
    expect(screen.getByText("SAMPLE")).toBeTruthy();
    expect(screen.getByTestId("traffic-chart-text")).toBeTruthy();
  });

  it.each([
    ["keywords", "wired-keyword-xyz"],
    ["pages", "/wired-page-xyz"],
    ["technical", "Wired issue xyz"],
    ["backlinks", "wired-domain-xyz.example"],
  ])("%s tab renders the loaded data", async (t, text) => {
    tab = t;
    mockSeo(ok(false));
    await renderPage();
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText("SAMPLE")).toBeNull();
  });

  it("shows the empty state", async () => {
    mockSeo({ status: "empty", mode: "live", reason: "no_data" });
    await renderPage();
    expect(screen.getByText("No data yet")).toBeTruthy();
  });

  it("shows the error state, never sample numbers", async () => {
    tab = "keywords";
    mockSeo({ status: "error", mode: "live", code: "unavailable" });
    await renderPage();
    expect(screen.getByText("This list is unavailable right now")).toBeTruthy();
    expect(screen.queryByText("SAMPLE")).toBeNull();
  });
});
