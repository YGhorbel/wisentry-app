import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { ANSWERS } from "@/lib/dashboard/content";
import { MODELS, PROMPTS, type LandscapeCompany, type ModelId, type PromptRow } from "@/lib/dashboard/data";
import { TEST_ANSWER_LABEL } from "@/lib/dashboard/sections";
import type { AnswersView, MentionsView, Sourced } from "@/lib/dashboard/source/types";

const loadSection = vi.fn();
let query = "";
vi.mock("@/server/dashboard/load", () => ({ loadSection: (...a: unknown[]) => loadSection(...a) }));
vi.mock("next/server", () => ({ connection: async () => {} }));
// Tooltip text is not in the DOM until hover: render every tooltip's content inline so the tests can read it.
vi.mock("@/components/shadcn/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ render, children }: { render?: unknown; children?: ReactNode }) => (isValidElement(render) ? render : <>{children}</>),
  TooltipContent: ({ children }: { children: ReactNode }) => <span data-testid="tip">{children}</span>,
}));
// The header info is a toggletip (issue #246 B8): its popover text counts as a tip too.
vi.mock("@/components/shadcn/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverTrigger: ({ children }: { children?: ReactNode }) => <button type="button">{children}</button>,
  PopoverContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverTitle: () => null,
  PopoverDescription: ({ children }: { children: ReactNode }) => <span data-testid="tip">{children}</span>,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/mentions",
  useSearchParams: () => new URLSearchParams(query),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));

import { DashboardShell } from "@/components/dashboard/shell";
import MentionsPage from "@/app/dashboard/mentions/page";

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => { cleanup(); loadSection.mockReset(); query = ""; });

/** The page is a Suspense whose child is an async server component: run it and render what it returns. */
async function renderPage(searchParams: Record<string, string> = {}, sample = true) {
  query = new URLSearchParams(searchParams).toString();
  const tree = MentionsPage({ searchParams: Promise.resolve(searchParams) }) as ReactElement<{ children: ReactElement }>;
  expect(tree.type).toBe(Suspense);
  const child = tree.props.children;
  expect(isValidElement(child)).toBe(true);
  const Loaded = child.type as (p: unknown) => Promise<ReactElement>;
  render(<DashboardShell sample={sample}>{await Loaded(child.props)}</DashboardShell>);
}

// ---- A fake live source: a small project whose names and numbers appear nowhere in the sample data ----

const DATES = ["2026-11-10", "2026-11-11", "2026-11-12"];
const zeroTotals = { visibility: 0, share: 0, sentiment: 0, position: 0 };
const company = (name: string, isBrand: boolean, share: number): LandscapeCompany => ({
  name, domain: `${name.toLowerCase().replace(/\s+/g, "")}.test`, isBrand,
  totals: { ...zeroTotals, visibility: share, share },
  byModel: Object.fromEntries(MODELS.map((m) => [m.id, zeroTotals])) as Record<ModelId, typeof zeroTotals>,
  series: { visibility: [share, share, share], share: [share, share, share], sentiment: [0, 0, 0], position: [0, 0, 0] },
});
const prompt = (id: string, text: string): PromptRow => ({
  id, text, tags: ["livetag"], enabled: true, visibility: 0.4, mentions: 7, sentiment: 0, position: 1.5, series: [0.4, 0.4, 0.4],
  byModel: Object.fromEntries(MODELS.map((m) => [m.id, 0.4])) as Record<ModelId, number>,
});

const LIVE: MentionsView = {
  snapshot: {
    dates: DATES,
    companies: [company("Quokka Labs", true, 0.6), company("Wombat Co", false, 0.4)],
    cards: { visibility: { value: 0, change: 0, series: [] }, share: { value: 0, change: 0, series: [] }, sentiment: { value: 0, change: 0, series: [] }, position: { value: 0, change: 0, series: [] } },
    totalPrompts: 2, totalRuns: 1234, lastUpdatedAt: "2026-11-12T08:00:00Z",
  },
  promptRows: ["live-p1", "live-p2"].map((id, i) => ({
    id, value: `Live prompt number ${i + 1}`, tags: ["livetag"], position: 1.5, mentions: 7,
    brandMentionPct: 40, competitorMentionPct: 20, averageWeightedMentions: 1 - i / 10,
    series: [{ id: "quokka", name: "Quokka Labs", color: "#000", isBrand: true, values: [40, 40, 40] }],
  })),
  totals: { pct: 41, prompts: 2, runs: 1234, citations: 0, series: DATES.map((date) => ({ date, value: 41 })) },
  share: {
    entries: [
      { name: "Quokka Labs", domain: "quokkalabs.test", isBrand: true, mentions: 987, share: 0.6, prompts: 2 },
      { name: "Wombat Co", domain: "wombatco.test", isBrand: false, mentions: 654, share: 0.4, prompts: 1 },
    ],
    total: 1641,
  },
  prompts: [prompt("live-p1", "Live prompt number 1"), prompt("live-p2", "Live prompt number 2")],
};

const live = <T,>(data: T): Sourced<T> => ({ status: "ok", mode: "live", isSample: false, asOf: "2026-11-12T08:00:00Z", data });
const liveAnswers = (answers: AnswersView["answers"]) => live<AnswersView>({ answers });
const tips = () => screen.queryAllByTestId("tip").map((t) => t.textContent ?? "");

/** Routes each loadSection call to the fake value for that section. */
function fake(mentions: Sourced<MentionsView>, answers: Sourced<AnswersView> = liveAnswers([])) {
  loadSection.mockImplementation(async (section: string) => (section === "mentions" ? mentions : answers));
}

describe("Mentions page wiring (live)", () => {
  it("loads mentions and answers for the range in the URL", async () => {
    fake(live(LIVE));
    await renderPage({ range: "7" });
    expect(loadSection).toHaveBeenCalledWith("mentions", { range: 7 });
    expect(loadSection).toHaveBeenCalledWith("answers", { range: 7 });
  });

  it("Visibility shows the live prompt rows and totals, never sample prompts or the SAMPLE label", async () => {
    fake(live(LIVE));
    await renderPage();
    expect(screen.getByText("Live prompt number 1")).toBeTruthy();
    expect(screen.getByText("Live prompt number 2")).toBeTruthy();
    expect(screen.getByText("41%")).toBeTruthy();
    expect(screen.getByText("1,234")).toBeTruthy();
    expect(screen.getByRole("button", { name: "livetag" })).toBeTruthy();
    expect(screen.queryByText(PROMPTS[0].text)).toBeNull();
    expect(screen.queryByText("SAMPLE")).toBeNull();
    expect(screen.getAllByText(/^Live/).length).toBeGreaterThan(0);
  });

  it("Share of Voice shows the live entries", async () => {
    fake(live(LIVE));
    await renderPage({ tab: "share" });
    expect(screen.getAllByText("Quokka Labs").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Wombat Co").length).toBeGreaterThan(0);
    expect(screen.getByText("987")).toBeTruthy();
    expect(screen.getByText("654")).toBeTruthy();
    expect(screen.queryByText("Lumen")).toBeNull();
    expect(screen.queryByText("SAMPLE")).toBeNull();
  });

  it("the prompt scope bar shows the live prompt's title", async () => {
    fake(live(LIVE));
    await renderPage({ prompt: "live-p2" });
    expect(screen.getByText("Scoped to prompt")).toBeTruthy();
    expect(screen.getByTitle("Live prompt number 2")).toBeTruthy();
  });

  it("Mention Runs shows the live answers for the prompt", async () => {
    const mine = { ...ANSWERS[0], id: "la1", promptId: "live-p1", text: "A live answer naming Quokka Labs" };
    const other = { ...ANSWERS[0], id: "la2", promptId: "live-p2", text: "An answer for the other prompt" };
    fake(live(LIVE), liveAnswers([mine, other]));
    await renderPage({ tab: "runs", prompt: "live-p1" });
    expect(screen.getByText("A live answer naming Quokka Labs")).toBeTruthy();
    expect(screen.queryByText("An answer for the other prompt")).toBeNull();
    expect(screen.queryByText(ANSWERS[0].text)).toBeNull();
    expect(screen.queryByText(/Sample mention runs/)).toBeNull();
    expect(screen.queryByText("SAMPLE")).toBeNull();
  });

  it("Mention Runs labels the dev stub's answers, and only those", async () => {
    const stub = { ...ANSWERS[0], id: "la1", promptId: "live-p1", text: "A stub answer", modelVersion: "stub-1" };
    const real = { ...ANSWERS[0], id: "la2", promptId: "live-p1", text: "A real engine answer", modelVersion: "gpt-test" };
    fake(live(LIVE), liveAnswers([stub, real]));
    await renderPage({ tab: "runs", prompt: "live-p1" }, false);
    const labels = screen.getAllByText(TEST_ANSWER_LABEL);
    expect(labels).toHaveLength(1);
    expect(labels[0].closest("[data-answer]")?.getAttribute("data-answer")).toBe("la1");
  });

  it("live Visibility and its header carry no sample wording, and name the live brand", async () => {
    fake(live(LIVE));
    await renderPage({}, false);
    expect(tips().length).toBeGreaterThan(1);
    for (const tip of tips()) expect(tip).not.toContain("Sample data");
    expect(tips().join(" ")).not.toContain("Lumen");
  });

  it("live Share of Voice carries no sample wording", async () => {
    fake(live(LIVE));
    await renderPage({ tab: "share" }, false);
    for (const tip of tips()) expect(tip).not.toContain("Sample data");
  });

  it("Mention Runs shows the empty state when the live answers are empty, never sample answers", async () => {
    fake(live(LIVE), { status: "empty", mode: "live", reason: "no_runs" });
    await renderPage({ tab: "runs", prompt: PROMPTS[0].id });
    expect(screen.getByText("No runs yet")).toBeTruthy();
    for (const a of ANSWERS) expect(screen.queryByText(a.text)).toBeNull();
  });

  it("Mention Runs says so when no live answer is for this prompt", async () => {
    fake(live(LIVE), liveAnswers([{ ...ANSWERS[0], id: "la2", promptId: "live-p2", text: "Not this prompt" }]));
    await renderPage({ tab: "runs", prompt: "live-p1" });
    expect(screen.getByText("No mention runs for this prompt.")).toBeTruthy();
  });

  it("shows the error state, never sample prompts", async () => {
    fake({ status: "error", mode: "live", code: "unavailable" });
    await renderPage();
    expect(screen.getByText("This list is unavailable right now")).toBeTruthy();
    expect(screen.queryByText(PROMPTS[0].text)).toBeNull();
    expect(screen.queryByText("SAMPLE")).toBeNull();
  });

  it("shows the error state on Share of Voice too", async () => {
    fake({ status: "error", mode: "live", code: "rate_limited" });
    await renderPage({ tab: "share" });
    expect(screen.getByText("Try again in a minute")).toBeTruthy();
    expect(screen.queryByText("Lumen")).toBeNull();
  });

  it("shows the empty state when there are no runs", async () => {
    fake({ status: "empty", mode: "live", reason: "no_runs" });
    await renderPage();
    expect(screen.getByText("No runs yet")).toBeTruthy();
    expect(screen.queryByText(PROMPTS[0].text)).toBeNull();
  });
});

describe("Mentions page wiring (sample)", () => {
  const sample = <T,>(data: T): Sourced<T> => ({ status: "ok", mode: "sample", isSample: true, asOf: "2026-11-12T08:00:00Z", data });

  it("keeps the sample prompts, labelled SAMPLE", async () => {
    fake(sample(LIVE), sample<AnswersView>({ answers: ANSWERS }));
    await renderPage();
    expect(screen.getByText("SAMPLE")).toBeTruthy();
    expect(screen.getByText(PROMPTS[0].text)).toBeTruthy();
  });

  it("keeps the Sample data wording in the header and the visibility tooltip", async () => {
    fake(sample(LIVE), sample<AnswersView>({ answers: ANSWERS }));
    await renderPage();
    expect(tips().some((t) => t.startsWith("Visibility counts runs") && t.endsWith("Sample data."))).toBe(true);
    expect(tips().some((t) => t.startsWith("Share of AI answers") && t.includes("Sample data."))).toBe(true);
  });

  it("never labels a sample answer as a test answer", async () => {
    const a = { ...ANSWERS[0], modelVersion: "stub-1" };
    fake(sample(LIVE), sample<AnswersView>({ answers: [a] }));
    await renderPage({ tab: "runs", prompt: a.promptId });
    expect(screen.getByText(a.text)).toBeTruthy();
    expect(screen.queryByText(TEST_ANSWER_LABEL)).toBeNull();
  });

  it("keeps the sample mention runs", async () => {
    fake(sample(LIVE), sample<AnswersView>({ answers: ANSWERS }));
    const a = ANSWERS[0];
    await renderPage({ tab: "runs", prompt: a.promptId });
    expect(screen.getByText(/Sample mention runs/)).toBeTruthy();
    expect(screen.getByText(a.text)).toBeTruthy();
    expect(screen.getByText("SAMPLE")).toBeTruthy();
  });
});
