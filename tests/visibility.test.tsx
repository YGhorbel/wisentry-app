import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { isValidElement, type ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { shareOfVoiceEntries, shareSlices } from "@/lib/dashboard/share-of-voice";
import {
  DEFAULT_PROMPT_ORDER,
  PROMPT_ORDER_OPTIONS,
  coercePromptOrder,
  orderPrompts,
  promptVisibilityRows,
  visibilityGrade,
  liveVisibilityTotals,
  visibilityTotals,
  type OrderablePrompt,
  type PromptVisibilityRow,
} from "@/lib/dashboard/visibility";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, replace() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/dashboard/shell", () => ({ useDashFilters: () => ({ model: "all", range: 30 }) }));
vi.mock("@/components/dashboard/chrome", async (orig) => ({
  ...(await orig<object>()),
  FilterBar: () => null,
  PageHeader: ({ info }: { info?: ReactNode }) => <p data-testid="header-info">{info}</p>,
}));
// Tooltip text is not in the DOM until hover: render it inline.
vi.mock("@/components/shadcn/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ render }: { render?: unknown }) => (isValidElement(render) ? render : null),
  TooltipContent: ({ children }: { children: ReactNode }) => <span data-testid="tip">{children}</span>,
}));

import { VisibilityBar } from "@/components/dashboard/visibility-bar";
import { VisibilityView } from "@/components/dashboard/visibility-view";

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

const prompt = (value: string, overrides: Partial<OrderablePrompt> = {}): OrderablePrompt => ({
  value,
  brandMentionPct: 0,
  competitorMentionPct: 0,
  averageWeightedMentions: 0,
  ...overrides,
});
const values = (list: OrderablePrompt[]) => list.map((p) => p.value);

describe("prompt order", () => {
  const list = [
    prompt("cheap flights", { brandMentionPct: 50, averageWeightedMentions: 1 }),
    prompt("zero waste tips", { brandMentionPct: 10, averageWeightedMentions: 9 }),
    prompt("how to brew coffee", { brandMentionPct: 90 }),
    prompt("best running shoes", { brandMentionPct: 50, averageWeightedMentions: 1 }),
    prompt("affordable laptops", { brandMentionPct: 50, averageWeightedMentions: 3 }),
  ];

  it("coerces unknown values to default", () => {
    for (const option of PROMPT_ORDER_OPTIONS) expect(coercePromptOrder(option.value)).toBe(option.value);
    expect(coercePromptOrder("newest")).toBe(DEFAULT_PROMPT_ORDER);
    expect(coercePromptOrder(null)).toBe(DEFAULT_PROMPT_ORDER);
  });

  it("breaks brand ties by weighted mentions then A–Z, without mutating", () => {
    const copy = [...list];
    expect(values(orderPrompts(list, "brand-desc"))).toEqual([
      "how to brew coffee",
      "affordable laptops",
      "best running shoes",
      "cheap flights",
      "zero waste tips",
    ]);
    expect(list).toEqual(copy);
  });
});

describe("share of voice", () => {
  it("shares add up to 1 and are sorted by mentions", () => {
    const { entries } = shareOfVoiceEntries(30, "all");
    expect(entries.reduce((sum, e) => sum + e.share, 0)).toBeCloseTo(1, 5);
    for (let i = 1; i < entries.length; i++) expect(entries[i - 1].mentions).toBeGreaterThanOrEqual(entries[i].mentions);
    expect(entries.filter((e) => e.isBrand)).toHaveLength(1);
  });

  it("keeps the brand and buckets the long tail into Others", () => {
    const { entries } = shareOfVoiceEntries(30, "all");
    const slices = shareSlices(entries, 2);
    expect(slices.some((s) => s.emphasis)).toBe(true);
    expect(slices.at(-1)?.name).toBe("Others");
    expect(slices.reduce((sum, s) => sum + s.value, 0)).toBe(entries.reduce((sum, e) => sum + e.mentions, 0));
  });
});

describe("visibility rows", () => {
  it("builds a brand series plus up to three competitors per prompt", () => {
    const rows = promptVisibilityRows(30, "all");
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.series.filter((s) => s.isBrand)).toHaveLength(1);
      expect(row.series.length).toBeLessThanOrEqual(4);
      for (const s of row.series) expect(s.values).toHaveLength(30);
    }
  });

  it("rolls totals up from the visible rows", () => {
    const rows = promptVisibilityRows(30, "all");
    const totals = visibilityTotals(30, rows);
    expect(totals.prompts).toBe(rows.length);
    expect(totals.pct).toBeGreaterThan(0);
    expect(visibilityTotals(30, []).runs).toBe(0);
  });

  it("grades like the KPI cards", () => {
    expect(visibilityGrade(80)).toBe("good");
    expect(visibilityGrade(60)).toBe("fair");
    expect(visibilityGrade(20)).toBe("poor");
  });
});

describe("live visibility totals", () => {
  const row = (id: string, mentions: number, values: number[]): PromptVisibilityRow => ({
    id, value: id, tags: [], position: 1, mentions, brandMentionPct: values.at(-1) ?? 0, competitorMentionPct: 0, averageWeightedMentions: 0,
    series: [{ id: "b", name: "B", color: "#000", isBrand: true, values }],
  });
  const rows = [row("p1", 3, [10, 20]), row("p2", 1, [50, 60])];
  const view = {
    promptRows: rows,
    totals: { pct: 33, prompts: 2, runs: 400, citations: 0, series: [{ date: "d1", value: 20 }, { date: "d2", value: 33 }] },
    snapshot: { dates: ["d1", "d2"] },
  };

  it("keeps the source's totals when every row is shown", () => {
    expect(liveVisibilityTotals(view, [...rows].reverse())).toBe(view.totals);
  });

  it("rolls a filtered set up from the live rows, mention-weighted", () => {
    const t = liveVisibilityTotals(view, [rows[1]]);
    expect(t.prompts).toBe(1);
    expect(t.runs).toBe(100); // a quarter of the mentions, a quarter of the runs
    expect(t.series).toEqual([{ date: "d1", value: 50 }, { date: "d2", value: 60 }]);
    expect(t.pct).toBe(60);
  });

  it("is empty when no row is shown", () => {
    const t = liveVisibilityTotals(view, []);
    expect(t.runs).toBe(0);
    expect(t.prompts).toBe(0);
  });
});

describe("visibility header names the current brand", () => {
  const info = () => screen.getByTestId("header-info").textContent ?? "";

  it("names the live brand from the prop, with no sample wording", () => {
    render(<VisibilityView isSample={false} brand="Quokka Labs" />);
    expect(info()).toBe("Visibility is the share of answers to that prompt that mention Quokka Labs.");
  });

  it("uses a neutral sentence when live data has no brand", () => {
    render(<VisibilityView isSample={false} brand={null} />);
    expect(info()).toBe("Visibility is the share of answers to that prompt that mention your brand.");
  });

  it("keeps the sample brand and the Sample data note in sample mode", () => {
    render(<VisibilityView />);
    expect(info()).toBe("Visibility is the share of answers to that prompt that mention Lumen. Sample data.");
  });
});

describe("visibility bar tooltip", () => {
  const totals = { pct: 41, prompts: 2, runs: 10, citations: 0, series: [] };
  // The bar's info is a B8 toggletip since B9: open it, then read its text.
  const tip = async () => {
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "About visibility" })));
    return (await screen.findByText(/across the 2 prompts shown/)).textContent ?? "";
  };

  it("drops the Sample data note with live data", async () => {
    render(<VisibilityBar totals={totals} isSample={false} />);
    const text = await tip();
    expect(text).toContain("across the 2 prompts shown");
    expect(text).not.toContain("Sample data");
  });

  it("keeps the Sample data note by default", async () => {
    render(<VisibilityBar totals={totals} />);
    expect(await tip()).toContain("Sample data.");
  });
});
