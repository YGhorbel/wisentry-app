import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { Suspense, isValidElement, type ReactElement } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));

import BoardPage from "@/app/dashboard/page";
import { OverviewView } from "@/components/dashboard/overview-view";
import { DashboardShell } from "@/components/dashboard/shell";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import { COLS, LEGACY_BOARD_V3, packWidgets } from "@/lib/dashboard/board-layout";
import { CITATION_DOMAINS } from "@/lib/dashboard/content";
import { buildMentions, buildSources, type Cell, type Rollups } from "@/lib/dashboard/source/compute";
import type { AnswersView, BoardData, ListenerMention, Sourced } from "@/lib/dashboard/source/types";
import type { WidgetId } from "@/lib/dashboard/widget-registry";
import { createRateLimiter } from "@/server/agents/rate-limit";
import { loadBoard } from "@/server/dashboard/board";
import { loadWith, type SectionParams } from "@/server/dashboard/load-core";

const AS_OF = "2026-11-18T08:00:00.000Z";
const ok = <T,>(data: T): Sourced<T> => ({ status: "ok", mode: "live", isSample: false, asOf: AS_OF, data });
const noRuns = { status: "empty", mode: "live", reason: "no_runs" } as const;
const noData = { status: "empty", mode: "live", reason: "no_data" } as const;
const down = { status: "error", mode: "live", code: "unavailable" } as const;
const SECTIONS = ["mentions", "answers", "sources", "searches", "seo"] as const;
const BOARD_KEYS = [...SECTIONS, "alerts", "listener"] as const;

const cell = (o: Partial<Cell> & Pick<Cell, "day" | "engineId" | "promptId" | "entityId">): Cell => ({ answers: 0, mentioned: 0, positionSum: 0, positioned: 0, positive: 0, neutral: 0, mixed: 0, negative: 0, ...o });
const ROLLUPS: Rollups = {
  today: "2026-11-18", engines: ["chatgpt"], lastRunAt: AS_OF,
  entities: [
    { id: "b", kind: "brand", name: "Livebrand", domains: ["livebrand.test"], enabled: true },
    { id: "r", kind: "competitor", name: "Liverival", domains: [], enabled: true },
  ],
  prompts: [{ id: "p1", text: "live prompt one", tags: [], enabled: true }, { id: "p2", text: "live prompt two", tags: [], enabled: true }],
  cells: [
    cell({ day: "2026-11-17", engineId: "chatgpt", promptId: "p1", entityId: "b", answers: 2, mentioned: 1, positive: 1, positionSum: 1, positioned: 1 }),
    cell({ day: "2026-11-17", engineId: "chatgpt", promptId: "p1", entityId: "r", answers: 2, mentioned: 2, neutral: 2, positionSum: 3, positioned: 2 }),
  ],
};
const mentionsOk = () => { const m = buildMentions(ROLLUPS, 30, "all"); if (m.status !== "ok") throw new Error(m.status); return ok(m.data); };
const sourcesOk = () =>
  ok(buildSources(
    { total: 3, answers: 2, domains: [{ domain: "live-domain.test", count: 3, share: 1, category: "other", changePercent: null }], urls: [], categories: [], byDayCategory: [] },
    { contentGaps: [], whatsChanged: { newUrls: [], droppedUrls: [], newDomains: [], droppedDomains: [] } },
  ));
const answersOk = (): Sourced<AnswersView> =>
  ok({ answers: [{ id: "a1", promptId: "p1", prompt: "which live serum works", model: "chatgpt", sentiment: "positive", when: AS_OF, text: "Livebrand works well.", citations: [] }] });

const allEmpty: BoardData = { mentions: noRuns, answers: noRuns, sources: noRuns, searches: noRuns, seo: noData, alerts: noData, listener: noData };
const linkupMention: ListenerMention = {
  id: "pst_abcdefghijklmnopqrst", source: "linkup:forum", kind: "mention", title: "Anyone tried a fragrance free serum?", url: "https://forum.example/t/123",
  community: "forum.example", postedAt: "2026-11-17T10:00:00.000Z", firstSeenAt: "2026-11-18T06:00:00.000Z", label: "question", intentStrength: "medium",
};

describe("loadBoard (A2b)", () => {
  it("loads nothing for the sample board", async () => {
    const load = vi.fn();
    expect(await loadBoard({ range: 30, model: "all" }, { mode: () => "sample", load: load as never })).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });
  it("loads the five sections, the monitor alerts and the Listener posts with the board's range (and model, for Mentions) in live mode", async () => {
    const load = vi.fn(async (s: string) => (["seo", "monitorAlerts", "listenerMentions"].includes(s) ? noData : noRuns));
    const board = await loadBoard({ range: 7, model: "claude" }, { mode: () => "live", load: load as never });
    expect(board).toEqual(allEmpty);
    expect(load).toHaveBeenCalledWith("mentions", { range: 7, model: "claude" });
    for (const s of ["answers", "sources", "searches", "seo", "monitorAlerts", "listenerMentions"]) expect(load).toHaveBeenCalledWith(s, { range: 7 });
    expect(load).toHaveBeenCalledTimes(7);
  });
  it("a signed-out request is unavailable for every section, never the dev project, and never fetches", async () => {
    const fetchSection = vi.fn();
    const limiter = createRateLimiter({ max: 50, windowMs: 60_000 });
    const load = (s: (typeof SECTIONS)[number], p: Partial<SectionParams>) =>
      loadWith({ mode: "live", getSession: async () => { throw new Error("signed out"); }, limiter, fetchSection: fetchSection as never, log: vi.fn(), now: () => 0 }, s, { range: p.range ?? 30, model: p.model ?? "all", limit: 50 });
    const board = await loadBoard({ range: 30, model: "all" }, { mode: () => "live", load: load as never });
    for (const s of BOARD_KEYS) expect(board?.[s]).toEqual(down);
    expect(fetchSection).not.toHaveBeenCalled();
  });
  it("a bad config shows every section as unavailable and loads nothing", async () => {
    const load = vi.fn();
    const board = await loadBoard({ range: 30, model: "all" }, { mode: () => { throw new Error("bad config"); }, load: load as never });
    for (const s of BOARD_KEYS) expect(board?.[s]).toEqual(down);
    expect(load).not.toHaveBeenCalled();
  });
});

describe("board page", () => {
  it("shows StateSkeleton while the board loads", () => {
    const tree = BoardPage() as ReactElement<{ fallback: unknown }>;
    expect(tree.type).toBe(Suspense);
    expect(isValidElement(tree.props.fallback)).toBe(true);
    expect((tree.props.fallback as ReactElement).type).toBe(StateSkeleton);
  });
});

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
});
// The board saves its layout on a 300 ms timer that outlives unmount. On a loaded host that save can land after the
// next test's beforeEach, so the next board loads the previous test's layout (the v4 key wins over the seeded v3 key).
// Cancel the timers a test leaves behind once its board is unmounted.
let timeouts: MockInstance<typeof setTimeout>;
beforeEach(() => { sessionStorage.clear(); localStorage.clear(); timeouts = vi.spyOn(globalThis, "setTimeout"); });
afterEach(() => {
  cleanup();
  for (const r of timeouts.mock.results) if (r.type === "return") clearTimeout(r.value);
  timeouts.mockRestore();
});

async function renderBoard(ids: WidgetId[], live?: BoardData) {
  localStorage.setItem(LEGACY_BOARD_V3, JSON.stringify({ version: 3, items: packWidgets(ids, COLS.lg) }));
  const view = render(<DashboardShell sample={!live}><OverviewView live={live} /></DashboardShell>);
  await waitFor(() => expect(screen.queryByRole("status", { name: "Loading board" })).toBeNull());
  return view;
}

// Each test here also renders the whole board (react-grid-layout and up to 9 widgets): CPU work, not a timer. Alone a
// test takes well under 1 s, but with the whole suite in parallel on a loaded host it can pass 5 s, so these get 15 s.
const BOARD = { timeout: 15_000 };

describe("live board widgets (A2b)", BOARD, () => {
  it("before the first run: pending states, no sample numbers, a live footer", async () => {
    const { container } = await renderBoard(["kpis", "landscape", "responses", "citations", "fanout", "seo", "emerging", "persona-cards", "competitor-changes"], allEmpty);
    const text = container.textContent ?? "";
    expect(screen.getAllByText("First run pending")).toHaveLength(5);
    expect(screen.getAllByText("No data yet")).toHaveLength(3); // seo, the weekly digest (no monitor alerts) and the Listener card (no posts)
    expect(screen.getAllByText("Not live yet")).toHaveLength(3); // emerging, personas, competitor changes
    expect(screen.getByRole("heading", { name: "This week" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Listener mentions" })).toBeTruthy();
    for (const s of ["Lumen", "Halo", "Sample board", "This week:", "· sample", CITATION_DOMAINS[0]!.domain]) expect(text).not.toContain(s);
    expect(text).toContain("Live board · no runs yet");
  });

  it("with live data: the founder's own brand, domains and answers, and honest gaps", async () => {
    const board: BoardData = { mentions: mentionsOk(), answers: answersOk(), sources: sourcesOk(), searches: noRuns, seo: down, alerts: noData, listener: ok({ mentions: [linkupMention] }) };
    const { container } = await renderBoard(["visibility", "sov-leaderboard", "responses", "sentiment", "citations", "citation-reddit", "top-queries", "seo"], board);
    const text = container.textContent ?? "";
    expect(screen.getAllByText("Livebrand").length).toBeGreaterThan(0);
    expect(text).toContain("live-domain.test");
    expect(text).toContain("which live serum works");
    expect(text).toContain("No data yet"); // reddit: the live source has no subreddits yet
    expect(text).toContain("First run pending"); // searches
    expect(text).toContain("This list is unavailable right now"); // seo
    for (const s of ["Lumen", "Halo", "Sample board", "· sample", CITATION_DOMAINS[0]!.domain]) expect(text).not.toContain(s);
    expect(text).toContain("Live board · 2 prompts");
  });

  it("a Linkup mentions result from one Listener run shows on the board, live and unlabelled", async () => {
    const board: BoardData = { ...allEmpty, listener: ok({ mentions: [linkupMention] }) };
    const { container } = await renderBoard(["kpis"], board);
    const link = screen.getByRole("link", { name: linkupMention.title });
    expect(link.getAttribute("href")).toBe(linkupMention.url);
    const text = container.textContent ?? "";
    expect(text).not.toContain("· sample");
    expect(screen.queryByText("SAMPLE")).toBeNull();
  });

  it("the sample board shows no Listener card and invents no posts", async () => {
    await renderBoard(["kpis"]);
    expect(screen.queryByRole("heading", { name: "Listener mentions" })).toBeNull();
  });

  it("the sample board is unchanged", async () => {
    const { container } = await renderBoard(["citations", "emerging", "visibility"]);
    const text = container.textContent ?? "";
    expect(text).toContain(CITATION_DOMAINS[0]!.domain);
    expect(text).toContain("· sample");
    expect(text).toContain("Halo");
    expect(text).toContain("Sample board");
    expect(text).toContain("This week:");
    expect(text).not.toContain("Not live yet");
    expect(text).not.toContain("First run pending");
  });
});
