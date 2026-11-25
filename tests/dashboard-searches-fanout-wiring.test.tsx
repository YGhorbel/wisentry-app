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
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/components/dashboard/shell", () => ({
  useDashFilters: () => ({ model: "all", range: 30, setModel: vi.fn(), setRange: vi.fn() }),
}));

import SearchesPage from "@/app/dashboard/searches/page";

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => { cleanup(); loadSection.mockReset(); });

const SAMPLE_VIEW: SearchesView = { stats: FANOUT_STATS, prompts: FANOUT, topQueries: FANOUT_TOP_QUERIES, terms: FANOUT_TERMS, wordChanges: FANOUT_WORD_CHANGES };

const LIVE_VIEW: SearchesView = {
  ...SAMPLE_VIEW,
  stats: { totalRuns: 4321, fanoutRuns: 10, avgQueriesPerFanoutRun: 2, byModel: [] },
  prompts: [{ id: "p-live", text: "zebra crossing prompt", queries: 7, avg: 2, fanoutRuns: 3, variations: [{ query: "zebra query one", count: 4 }] }],
};

function respond(searches: unknown) {
  loadSection.mockImplementation(async (section: string) =>
    section === "searches" ? searches : { status: "empty", mode: "sample", reason: "no_data" });
}

async function renderPage(searchParams: Record<string, string> = {}) {
  const tree = SearchesPage({ searchParams: Promise.resolve(searchParams) }) as ReactElement<{ children: ReactElement }>;
  expect(tree.type).toBe(Suspense);
  const child = tree.props.children;
  expect(isValidElement(child)).toBe(true);
  const Loaded = child.type as (p: unknown) => Promise<ReactElement>;
  render(await Loaded(child.props));
}

const ok = (isSample: boolean, data: SearchesView): Sourced<SearchesView> => ({
  status: "ok", mode: isSample ? "sample" : "live", isSample, asOf: "2026-11-17T10:00:00Z", data,
});

describe("Searches page, Fan-out tab", () => {
  it("loads the searches section with the range", async () => {
    respond(ok(true, SAMPLE_VIEW));
    await renderPage();
    expect(loadSection).toHaveBeenCalledWith("searches", { range: 30 });
  });

  it("passes range 7 from the URL, and falls back to 30 on junk", async () => {
    respond(ok(true, SAMPLE_VIEW));
    await renderPage({ range: "7" });
    expect(loadSection).toHaveBeenCalledWith("searches", { range: 7 });
    loadSection.mockClear();
    await renderPage({ range: "junk" });
    expect(loadSection).toHaveBeenCalledWith("searches", { range: 30 });
  });

  it("shows sample data labelled SAMPLE by default", async () => {
    respond(ok(true, SAMPLE_VIEW));
    await renderPage();
    expect(screen.getByText("SAMPLE")).toBeTruthy();
    expect(screen.getAllByText(FANOUT[0].text).length).toBeGreaterThan(0);
  });

  it("renders the loaded data, not the constants", async () => {
    respond(ok(false, LIVE_VIEW));
    await renderPage();
    expect(screen.queryByText("SAMPLE")).toBeNull();
    expect(screen.getByText(/^Live/)).toBeTruthy();
    expect(screen.getByText("zebra crossing prompt")).toBeTruthy();
    expect(screen.getByText("4,321")).toBeTruthy();
    expect(screen.queryAllByText(FANOUT[0].text)).toHaveLength(0);
  });

  it("shows the empty state", async () => {
    respond({ status: "empty", mode: "live", reason: "no_data" });
    await renderPage();
    expect(screen.getByText("No data yet")).toBeTruthy();
    expect(screen.queryAllByText(FANOUT[0].text)).toHaveLength(0);
  });

  it("shows the error state, never sample rows", async () => {
    respond({ status: "error", mode: "live", code: "unavailable" });
    await renderPage();
    expect(screen.getByText("This list is unavailable right now")).toBeTruthy();
    expect(screen.queryByText("SAMPLE")).toBeNull();
    expect(screen.queryAllByText(FANOUT[0].text)).toHaveLength(0);
  });
});
