import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, replace() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/dashboard/shell", () => ({ useDashFilters: () => ({ model: "all", range: 30 }) }));

import { HeadlineCards } from "@/components/dashboard/chrome";
import { StatCard } from "@/components/dashboard/citations-parts";
import { FanoutView } from "@/components/dashboard/fanout-view";
import { ShareView } from "@/components/dashboard/share-view";
import { VisibilityBar } from "@/components/dashboard/visibility-bar";
import { FANOUT, FANOUT_STATS, FANOUT_TERMS, FANOUT_TOP_QUERIES, FANOUT_WORD_CHANGES } from "@/lib/dashboard/content";
import { METRIC_META, snapshot } from "@/lib/dashboard/data";

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

/** The B8 toggletip: a native button that a keyboard reaches and that opens its text on a press. */
async function expectToggletip(name: string, text: string | RegExp) {
  const button = screen.getByRole("button", { name });
  expect(button.tagName).toBe("BUTTON");
  expect(button.getAttribute("type")).toBe("button");
  expect(button.getAttribute("aria-expanded")).toBe("false");
  await act(async () => fireEvent.click(button));
  expect(button.getAttribute("aria-expanded")).toBe("true");
  expect(await screen.findByText(text)).toBeTruthy();
  return button;
}

describe("info toggletips replace hover-only info icons (issue #246 B9)", () => {
  it("visibility bar", async () => {
    render(<VisibilityBar totals={{ pct: 41, prompts: 2, runs: 10, citations: 0, series: [] }} isSample={false} />);
    await expectToggletip("About visibility", /across the 2 prompts shown/);
  });

  it("share of voice leaderboard column heads", async () => {
    render(<ShareView embedded />);
    await expectToggletip("About Share", "This brand's share of all brand + competitor mentions.");
    expect(screen.getByRole("button", { name: "About Mentions" }).tagName).toBe("BUTTON");
    expect(screen.getByRole("button", { name: "About Prompts" }).tagName).toBe("BUTTON");
  });

  it("citations stat card", async () => {
    render(<StatCard title="Total citations" tip="Every source link the answers cite." value="12" />);
    await expectToggletip("About Total citations", "Every source link the answers cite.");
  });

  it("query fan-out cards", async () => {
    render(
      <FanoutView
        embedded
        value={{
          status: "ok",
          mode: "sample",
          isSample: true,
          asOf: new Date(0).toISOString(),
          data: { stats: FANOUT_STATS, prompts: FANOUT, topQueries: FANOUT_TOP_QUERIES, terms: FANOUT_TERMS, wordChanges: FANOUT_WORD_CHANGES },
        }}
      />,
    );
    await expectToggletip("About Search Prompt Runs", /How many times your prompts were run/);
    expect(screen.getByRole("button", { name: "About Top Queries" }).tagName).toBe("BUTTON");
    expect(screen.getByRole("button", { name: "About Word Changes" }).tagName).toBe("BUTTON");
  });
});

describe("headline cards keep the info button out of the link (issue #246 B9)", () => {
  it("each card has its details link and a separate info button", async () => {
    const data = snapshot(30, "all");
    render(<HeadlineCards cards={data.cards} companies={data.companies} />);
    for (const meta of Object.values(METRIC_META)) {
      const link = screen.getByRole("link", { name: `${meta.label}: view details` });
      expect(link.getAttribute("href")).toBe(meta.href);
      const button = screen.getByRole("button", { name: `About ${meta.label}` });
      expect(button.closest("a")).toBeNull();
      expect(within(link).queryByRole("button")).toBeNull();
    }
    await expectToggletip(`About ${METRIC_META.visibility.label}`, METRIC_META.visibility.info);
  });
});
