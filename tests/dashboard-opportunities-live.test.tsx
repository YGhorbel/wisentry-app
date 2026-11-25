import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

vi.mock("@/components/dashboard/chrome", async (orig) => ({
  ...(await orig<object>()),
  PageHeader: ({ info }: { info?: ReactNode }) => <p data-testid="header-info">{info}</p>,
}));

import { OpportunitiesView } from "@/components/dashboard/opportunities-view";
import { OPPORTUNITIES } from "@/lib/dashboard/content";

afterEach(cleanup);

describe("OpportunitiesView", () => {
  it("keeps the sample path with no data", () => {
    render(<OpportunitiesView />);
    expect(screen.getByText(/November 9, 2026/)).toBeTruthy();
    expect(screen.getByText(OPPORTUNITIES.items[0]!.title)).toBeTruthy();
    expect(screen.getByTestId("header-info").textContent).toContain("Sample data.");
  });

  it("shows an empty state for live data with no items", () => {
    const { container } = render(
      <OpportunitiesView isSample={false} opportunities={{ citationTotal: 120, summary: [], items: [] }} />,
    );
    expect(screen.getByText(/No opportunities yet/)).toBeTruthy();
    expect(container.textContent).not.toContain("November 9, 2026");
    expect(container.textContent).not.toContain(OPPORTUNITIES.summary[0]!);
    expect(screen.getByTestId("header-info").textContent).not.toContain("Sample data");
  });

  it("renders live items", () => {
    const item = { ...OPPORTUNITIES.items[0]!, title: "Live item title" };
    render(
      <OpportunitiesView isSample={false} opportunities={{ citationTotal: 5, summary: ["Live summary line"], items: [item] }} />,
    );
    expect(screen.getByText("Live item title")).toBeTruthy();
    expect(screen.getByText("Live summary line")).toBeTruthy();
    expect(screen.queryByText(/November 9, 2026/)).toBeNull();
  });

  it.each(["loading", "error"] as const)("shows no sample or live claim while %s", (state) => {
    const { container } = render(<OpportunitiesView unavailable={state} />);
    expect(container.textContent).not.toContain(OPPORTUNITIES.summary[0]!);
    expect(screen.queryByText(OPPORTUNITIES.items[0]!.title)).toBeNull();
    expect(container.textContent).not.toContain("November 9, 2026");
    expect(screen.getByTestId("header-info").textContent).not.toContain("live citation picture");
    expect(screen.getByTestId("unavailable-note").textContent).toContain(state === "loading" ? "Loading" : "unavailable");
  });

  it("claims the live citation picture only for live data", () => {
    render(<OpportunitiesView isSample={false} opportunities={{ citationTotal: 0, summary: [], items: [] }} />);
    expect(screen.getByTestId("header-info").textContent).toContain("live citation picture");
  });
});

describe("SourcesSection opportunities states", () => {
  it("renders no sample items when sources errored", async () => {
    vi.resetModules();
    vi.doMock("@/components/dashboard/section-frame", () => ({
      SectionFrame: ({ children }: { children: (a: { tab: string; promptId: null }) => ReactNode }) => <>{children({ tab: "opportunities", promptId: null })}</>,
    }));
    const { SourcesSection } = await import("@/components/dashboard/sources-section");
    const { container } = render(<SourcesSection sources={{ status: "error", mode: "live", code: "unavailable" }} />);
    expect(container.textContent).not.toContain(OPPORTUNITIES.summary[0]!);
    expect(screen.getByTestId("unavailable-note")).toBeTruthy();
    vi.doUnmock("@/components/dashboard/section-frame");
  });
});
