import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/components/dashboard/shell", () => ({ useDashFilters: () => ({ model: "all", range: 30 }) }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));

/** Sample rows, with one unsafe URL among the first rows the widget shows. */
vi.mock("@/lib/dashboard/content", async (orig) => {
  const real = await orig<typeof import("@/lib/dashboard/content")>();
  const [first, second, ...rest] = real.CITATION_URLS;
  return {
    ...real,
    CITATION_URLS: [first, { ...second, url: "javascript:alert(1)" }, ...rest],
  };
});

import { BoardWidget } from "@/components/dashboard/board-widgets";
import { CITATION_URLS } from "@/lib/dashboard/content";

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

describe("Board citation-urls widget", () => {
  it("renders each safe citation URL as an external link", () => {
    render(<BoardWidget id="citation-urls" />);
    const links = screen.getAllByRole("link");
    expect(links.length).toBeGreaterThanOrEqual(1);
    expect(links[0].getAttribute("href")).toBe(CITATION_URLS[0].url);
    expect(links[0].textContent).toBe(CITATION_URLS[0].url.replace(/^https?:\/\//, ""));
    for (const a of links) {
      expect(a.getAttribute("href")).toMatch(/^https?:\/\//);
      expect(a.getAttribute("target")).toBe("_blank");
      expect(a.getAttribute("rel")).toContain("noopener");
      expect(a.getAttribute("rel")).toContain("noreferrer");
    }
  });

  it("keeps an unsafe URL as plain text, not a link", () => {
    render(<BoardWidget id="citation-urls" />);
    const unsafe = screen.getByText("javascript:alert(1)");
    expect(unsafe.closest("a")).toBeNull();
    for (const a of screen.getAllByRole("link")) expect(a.getAttribute("href")).not.toContain("javascript");
  });
});
