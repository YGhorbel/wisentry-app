import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isValidElement, Suspense, type ReactElement } from "react";
import { SAMPLE_PAGE_WATCHES } from "@/lib/dashboard/gtm-data";
import type { PageWatchView, Sourced } from "@/lib/dashboard/source/types";

const loadSection = vi.fn();
vi.mock("@/server/dashboard/load", () => ({ loadSection: (...a: unknown[]) => loadSection(...a) }));
vi.mock("server-only", () => ({}));
vi.mock("@/app/dashboard/settings/actions", () => ({ addPageWatch: vi.fn(), removePageWatch: vi.fn() }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/settings/competitors",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

import CompetitorsPage from "@/app/dashboard/settings/competitors/page";

afterEach(() => { cleanup(); loadSection.mockReset(); });

async function renderPage() {
  const tree = CompetitorsPage() as ReactElement<{ children: ReactElement }>;
  expect(tree.type).toBe(Suspense);
  const child = tree.props.children;
  expect(isValidElement(child)).toBe(true);
  const Loaded = child.type as (p: unknown) => Promise<ReactElement>;
  render(await Loaded(child.props));
}

const settingsOk = (competitors: { id?: string; name: string; domain: string }[]) => ({ status: "ok", mode: "live", isSample: false, asOf: "2026-11-17T10:00:00Z", data: { competitors } });
/** One answer per section, so the page's two loads each get their own. */
const answer = (watches: unknown, settings: unknown = settingsOk([])) => loadSection.mockImplementation(async (s: string) => (s === "settings" ? settings : watches));

const ok = (isSample: boolean, data: PageWatchView = SAMPLE_PAGE_WATCHES): Sourced<PageWatchView> => ({
  status: "ok", mode: isSample ? "sample" : "live", isSample, asOf: "2026-11-17T10:00:00Z", data,
});

describe("Settings > Competitors page", () => {
  it("loads pageWatches and keeps the SAMPLE label in sample mode", async () => {
    answer(ok(true));
    await renderPage();
    expect(loadSection).toHaveBeenCalledWith("pageWatches");
    expect(screen.getByRole("heading", { name: "Watched pages" })).toBeTruthy();
    expect(screen.getAllByText("SAMPLE").length).toBeGreaterThan(0);
  });

  it("shows live watches as Not matched yet", async () => {
    answer(ok(false, {
      watches: [{ id: "pw_1", entityId: "ent_live", url: "https://rival.example.com/pricing", status: "active" }],
    }));
    await renderPage();
    expect(screen.getByText("Not matched yet")).toBeTruthy();
    expect(screen.getByText(/rival\.example\.com/)).toBeTruthy();
  });

  it("names the competitor and offers Add and Remove on live data", async () => {
    answer(
      ok(false, { watches: [{ id: "pw_1", entityId: "ent_live", url: "https://rival.example.com/pricing", status: "active" }] }),
      settingsOk([{ id: "ent_live", name: "Rival Co", domain: "rival.example.com" }]),
    );
    await renderPage();
    expect(screen.getByText("Rival Co")).toBeTruthy();
    expect(screen.queryByText("Not matched yet")).toBeNull();
    expect(screen.getByRole("button", { name: "Add page" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /More actions/ })).toBeTruthy();
  });

  it("stays read-only on the sample", async () => {
    answer(ok(true));
    await renderPage();
    expect(screen.queryByRole("button", { name: "Add page" })).toBeNull();
  });

  it("shows the empty state", async () => {
    answer({ status: "empty", mode: "live", reason: "no_data" });
    await renderPage();
    expect(screen.getByText("No data yet")).toBeTruthy();
  });

  it("shows the error state", async () => {
    answer({ status: "error", mode: "live", code: "unavailable" });
    await renderPage();
    expect(screen.queryByText("Not matched yet")).toBeNull();
    expect(screen.getByRole("heading", { name: "Watched pages" })).toBeTruthy();
  });
});
