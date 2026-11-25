import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { isValidElement, Suspense, type ReactElement } from "react";
import { ANSWERS } from "@/lib/dashboard/content";
import type { AnswersView, Sourced } from "@/lib/dashboard/source/types";

const loadSection = vi.fn();
let tab = "responses";
vi.mock("@/server/dashboard/load", () => ({ loadSection: (...a: unknown[]) => loadSection(...a) }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/answers",
  useSearchParams: () => new URLSearchParams(`tab=${tab}`),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));

import { DashboardShell } from "@/components/dashboard/shell";
import AnswersPage from "@/app/dashboard/answers/page";

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => { cleanup(); loadSection.mockReset(); tab = "responses"; });

/** The page is a Suspense whose child is an async server component: run it and render what it returns. */
async function renderPage(searchParams: Record<string, string> = {}) {
  const tree = AnswersPage({ searchParams: Promise.resolve(searchParams) }) as ReactElement<{ children: ReactElement }>;
  expect(tree.type).toBe(Suspense);
  const child = tree.props.children;
  expect(isValidElement(child)).toBe(true);
  const Loaded = child.type as (p: unknown) => Promise<ReactElement>;
  render(<DashboardShell>{await Loaded(child.props)}</DashboardShell>);
}

const answers = ANSWERS.slice(0, 2).map((a, i) => ({ ...a, text: `Loaded answer ${i}` }));
const ok = (isSample: boolean, data: AnswersView = { answers }): Sourced<AnswersView> => ({
  status: "ok", mode: isSample ? "sample" : "live", isSample, asOf: "2026-11-17T10:00:00Z", data,
});

describe("Answers page wiring", () => {
  it("calls loadSection with answers and the default range", async () => {
    loadSection.mockResolvedValue(ok(true));
    await renderPage();
    expect(loadSection).toHaveBeenCalledWith("answers", { range: 30 });
  });

  it("passes the range from the URL", async () => {
    loadSection.mockResolvedValue(ok(true));
    await renderPage({ range: "7" });
    expect(loadSection).toHaveBeenCalledWith("answers", { range: 7 });
  });

  it("renders loaded answers in Responses, labelled SAMPLE", async () => {
    loadSection.mockResolvedValue(ok(true));
    await renderPage();
    expect(screen.getByText("SAMPLE")).toBeTruthy();
    expect(screen.getByText("Loaded answer 0")).toBeTruthy();
    expect(screen.queryByText(ANSWERS[2].text)).toBeNull();
  });

  it("renders loaded answers in Sentiment", async () => {
    tab = "sentiment";
    const loaded = ANSWERS.slice(0, 1).map((a) => ({ ...a, sentiment: "positive" as const, text: "Loaded praise" }));
    loadSection.mockResolvedValue(ok(false, { answers: loaded }));
    await renderPage();
    expect(screen.getByText("Loaded praise")).toBeTruthy();
    expect(screen.queryByText("SAMPLE")).toBeNull();
    expect(screen.getByText(/^Live/)).toBeTruthy();
  });

  it("sentiment shows counts and score from the answers, not constants", async () => {
    tab = "sentiment";
    const loaded = [
      { ...ANSWERS[0], id: "x1", sentiment: "positive" as const },
      { ...ANSWERS[0], id: "x2", sentiment: "negative" as const },
      { ...ANSWERS[0], id: "x3", sentiment: "positive" as const },
    ];
    loadSection.mockResolvedValue(ok(false, { answers: loaded }));
    await renderPage();
    expect(screen.getAllByText("67").length).toBeGreaterThan(0);
    expect(screen.getByText("out of 100").previousElementSibling?.textContent).toBe("67");
    expect(screen.queryByText("248")).toBeNull();
    expect(screen.queryByText("SAMPLE")).toBeNull();
  });

  it("sentiment shows an empty state for an empty list", async () => {
    tab = "sentiment";
    loadSection.mockResolvedValue(ok(false, { answers: [] }));
    await renderPage();
    expect(screen.getByText("No answers to score yet")).toBeTruthy();
  });

  it("sentiment keeps the SAMPLE badge on the fallback", async () => {
    tab = "sentiment";
    loadSection.mockResolvedValue(ok(true));
    await renderPage();
    expect(screen.getByText("SAMPLE")).toBeTruthy();
  });

  it("shows the empty state", async () => {
    loadSection.mockResolvedValue({ status: "empty", mode: "live", reason: "no_data" });
    await renderPage();
    expect(screen.getByText("No data yet")).toBeTruthy();
  });

  it("shows the error state, never sample answers", async () => {
    loadSection.mockResolvedValue({ status: "error", mode: "live", code: "unavailable" });
    await renderPage();
    expect(screen.getByText("This list is unavailable right now")).toBeTruthy();
    expect(screen.queryByText(ANSWERS[0].text)).toBeNull();
  });
});
