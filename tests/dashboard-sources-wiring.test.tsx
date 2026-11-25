import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { isValidElement, Suspense, type ReactElement } from "react";
import { CITATION_DOMAINS, totalCitationCount } from "@/lib/dashboard/content";
import { sampleSource } from "@/lib/dashboard/source/sample";
import type { SourcesView, Sourced } from "@/lib/dashboard/source/types";

const loadSection = vi.fn();
vi.mock("@/server/dashboard/load", () => ({ loadSection: (...a: unknown[]) => loadSection(...a) }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/sources",
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/components/dashboard/shell", () => ({
  useDashFilters: () => ({ model: "all", range: 30, setModel: vi.fn(), setRange: vi.fn() }),
}));

import SourcesPage from "@/app/dashboard/sources/page";

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => { cleanup(); loadSection.mockReset(); });

async function sampleView(): Promise<SourcesView> {
  const r = await sampleSource.sources({ projectId: "p", range: 30, model: "all" });
  if (r.status !== "ok") throw new Error("sample not ok");
  return r.data;
}

const ok = (isSample: boolean, data: SourcesView): Sourced<SourcesView> => ({
  status: "ok", mode: isSample ? "sample" : "live", isSample, asOf: "2026-11-17T10:00:00Z", data,
});

function respond(sources: unknown) {
  loadSection.mockImplementation(async (section: string) =>
    section === "sources" ? sources : { status: "empty", mode: "sample", reason: "no_data" });
}

async function renderPage(searchParams: Record<string, string> = {}) {
  const tree = SourcesPage({ searchParams: Promise.resolve(searchParams) }) as ReactElement<{ children: ReactElement }>;
  expect(tree.type).toBe(Suspense);
  const child = tree.props.children;
  expect(isValidElement(child)).toBe(true);
  const Loaded = child.type as (p: unknown) => Promise<ReactElement>;
  render(await Loaded(child.props));
}

describe("Sources page, Citations tab", () => {
  it("loads the sources section with the range", async () => {
    respond(ok(true, await sampleView()));
    await renderPage();
    expect(loadSection).toHaveBeenCalledWith("sources", { range: 30 });
  });

  it("passes range 7 from the URL, and falls back to 30 on junk", async () => {
    respond(ok(true, await sampleView()));
    await renderPage({ range: "7" });
    expect(loadSection).toHaveBeenCalledWith("sources", { range: 7 });
    loadSection.mockClear();
    await renderPage({ range: "junk" });
    expect(loadSection).toHaveBeenCalledWith("sources", { range: 30 });
  });

  it("shows the sample numbers labelled SAMPLE", async () => {
    respond(ok(true, await sampleView()));
    await renderPage();
    expect(screen.getByText("SAMPLE")).toBeTruthy();
    expect(screen.getByText(totalCitationCount().toLocaleString())).toBeTruthy();
    expect(screen.getByText(CITATION_DOMAINS[0].domain)).toBeTruthy();
  });

  it("renders the loaded data, not the constants", async () => {
    const base = await sampleView();
    const live: SourcesView = {
      ...base,
      domains: [{ domain: "zebra-cited.example", count: 777, category: "other", share: 1, changePercent: 5, exampleTitle: "z" }],
      urls: [],
      contentGaps: [],
    };
    respond(ok(false, live));
    await renderPage();
    expect(screen.queryByText("SAMPLE")).toBeNull();
    expect(screen.getByText(/^Live/)).toBeTruthy();
    expect(screen.getByText("zebra-cited.example")).toBeTruthy();
    expect(screen.getAllByText("777").length).toBeGreaterThan(0);
    expect(screen.queryByText(CITATION_DOMAINS[0].domain)).toBeNull();
  });

  it("shows the empty state", async () => {
    respond({ status: "empty", mode: "live", reason: "no_data" });
    await renderPage();
    expect(screen.getByText("No data yet")).toBeTruthy();
    expect(screen.queryByText(CITATION_DOMAINS[0].domain)).toBeNull();
  });

  it("shows the error state, never sample rows", async () => {
    respond({ status: "error", mode: "live", code: "unavailable" });
    await renderPage();
    expect(screen.getByText("This list is unavailable right now")).toBeTruthy();
    expect(screen.queryByText("SAMPLE")).toBeNull();
    expect(screen.queryByText(CITATION_DOMAINS[0].domain)).toBeNull();
  });
});
