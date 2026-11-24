import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { isValidElement, Suspense, type ReactElement } from "react";
import { FANOUT, FANOUT_STATS, FANOUT_TERMS, FANOUT_TOP_QUERIES, FANOUT_WORD_CHANGES } from "@/lib/dashboard/content";
import type { SearchesView, Sourced } from "@/lib/dashboard/source/types";

const loadSection = vi.fn();
vi.mock("@/server/dashboard/load", () => ({ loadSection: (...a: unknown[]) => loadSection(...a) }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/searches",
  useSearchParams: () => new URLSearchParams("tab=web-queries&prompt=p-live"),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/components/dashboard/shell", () => ({
  useDashFilters: () => ({ model: "all", range: 30, setModel: vi.fn(), setRange: vi.fn() }),
}));

import SearchesPage from "@/app/dashboard/searches/page";
import { SearchesSection } from "@/components/dashboard/searches-section";

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => { cleanup(); loadSection.mockReset(); });

const SAMPLE_VIEW: SearchesView = { stats: FANOUT_STATS, prompts: FANOUT, topQueries: FANOUT_TOP_QUERIES, terms: FANOUT_TERMS, wordChanges: FANOUT_WORD_CHANGES };
const LIVE_VIEW: SearchesView = {
  ...SAMPLE_VIEW,
  prompts: [{ id: "p-live", text: "zebra crossing prompt", queries: 7, avg: 2, fanoutRuns: 3, variations: [{ query: "zebra query one", count: 4 }] }],
};
const ok = (isSample: boolean, data: SearchesView): Sourced<SearchesView> => ({
  status: "ok", mode: isSample ? "sample" : "live", isSample, asOf: "2026-11-17T10:00:00Z", data,
});

async function renderPage() {
  const tree = SearchesPage({ searchParams: Promise.resolve({}) }) as ReactElement<{ children: ReactElement }>;
  expect(tree.type).toBe(Suspense);
  const child = tree.props.children;
  expect(isValidElement(child)).toBe(true);
  const Loaded = child.type as (p: unknown) => Promise<ReactElement>;
  render(await Loaded(child.props));
}
function respond(searches: unknown) {
  loadSection.mockImplementation(async (s: string) => (s === "searches" ? searches : { status: "empty", mode: "sample", reason: "no_data" }));
}

describe("Searches page, Web queries tab", () => {
  it("renders the loaded variations, not the constants, with no SAMPLE badge", async () => {
    respond(ok(false, LIVE_VIEW));
    await renderPage();
    expect(screen.getByText("zebra query one")).toBeTruthy();
    expect(screen.getByText("4×")).toBeTruthy();
    expect(screen.queryByText("SAMPLE")).toBeNull();
    expect(screen.getByText(/^Live/)).toBeTruthy();
  });

  it("labels loaded sample data SAMPLE", async () => {
    respond(ok(true, LIVE_VIEW));
    await renderPage();
    expect(screen.getByText("zebra query one")).toBeTruthy();
    expect(screen.getByText("SAMPLE")).toBeTruthy();
  });

  it("shows the error state, never sample rows", async () => {
    respond({ status: "error", mode: "live", code: "unavailable" });
    await renderPage();
    expect(screen.getByText("This list is unavailable right now")).toBeTruthy();
    expect(screen.queryByText("SAMPLE")).toBeNull();
  });

  it("falls back to the labelled built-in sample when no searches prop is passed", () => {
    render(<SearchesSection />);
    expect(screen.getByText("SAMPLE")).toBeTruthy();
  });
});
