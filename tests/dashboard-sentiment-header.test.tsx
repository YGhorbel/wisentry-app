import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { ANSWERS } from "@/lib/dashboard/content";

vi.mock("@/components/dashboard/shell", () => ({ useDashFilters: () => ({ model: "all", range: 30 }) }));
vi.mock("@/components/dashboard/chrome", async (orig) => ({
  ...(await orig<object>()),
  FilterBar: () => null,
  // The real info text sits in a tooltip that is not in the DOM until hover: show it.
  PageHeader: ({ info }: { info?: ReactNode }) => <p data-testid="header-info">{info}</p>,
}));

import { SentimentView } from "@/components/dashboard/sentiment-view";

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

const answers = ANSWERS.slice(0, 2);

describe("SentimentView header info", () => {
  it("has no Sample data wording with live answers", () => {
    render(<SentimentView answers={answers} isSample={false} />);
    const info = screen.getByTestId("header-info").textContent ?? "";
    expect(info).toContain("Positive counts as 100");
    expect(info).not.toContain("Sample data");
  });

  it("keeps Sample data wording on the sample fallback", () => {
    render(<SentimentView answers={answers} isSample={true} />);
    expect(screen.getByTestId("header-info").textContent).toContain("Sample data.");
  });

  it("defaults to labelled sample when the flag is not passed", () => {
    render(<SentimentView answers={answers} />);
    expect(screen.getByTestId("header-info").textContent).toContain("Sample data.");
  });
});
