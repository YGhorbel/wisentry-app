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
});
