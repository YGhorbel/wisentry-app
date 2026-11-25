import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, replace() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/dashboard/shell", () => ({ useDashFilters: () => ({ model: "all", range: 30 }) }));
vi.mock("@/components/dashboard/chrome", async (orig) => ({
  ...(await orig<object>()),
  FilterBar: () => null,
  // The real info text sits in a tooltip that is not in the DOM until hover: show it.
  PageHeader: ({ info }: { info?: ReactNode }) => <p data-testid="header-info">{info}</p>,
}));

import { CitationsView } from "@/components/dashboard/citations-view";
import { ShareView } from "@/components/dashboard/share-view";
import { VisibilityView } from "@/components/dashboard/visibility-view";

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

const views: Record<string, (isSample?: boolean) => ReactNode> = {
  CitationsView: (s) => <CitationsView value={undefined} {...(s === undefined ? {} : { isSample: s })} />,
  ShareView: (s) => <ShareView {...(s === undefined ? {} : { isSample: s })} />,
  VisibilityView: (s) => <VisibilityView {...(s === undefined ? {} : { isSample: s })} />,
};

describe.each(Object.entries(views))("%s header info", (_name, make) => {
  it("hides Sample data wording with live data", () => {
    render(make(false));
    const info = screen.getByTestId("header-info").textContent ?? "";
    expect(info.length).toBeGreaterThan(10);
    expect(info).not.toContain("Sample data");
  });

  it("shows Sample data wording when isSample is true", () => {
    render(make(true));
    expect(screen.getByTestId("header-info").textContent).toContain("Sample data.");
  });

  it("defaults to labelled sample when the flag is omitted", () => {
    render(make());
    expect(screen.getByTestId("header-info").textContent).toContain("Sample data.");
  });
});
