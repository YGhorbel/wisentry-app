import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

vi.mock("@/components/dashboard/shell", () => ({ useDashFilters: () => ({ model: "all", range: 30 }) }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));
import { WonLostWidget } from "@/components/dashboard/won-lost";
import { BoardWidget } from "@/components/dashboard/board-widgets";
import { ZERO_TOTALS, sampleWonLost } from "@/lib/dashboard/won-lost";

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

describe("won and lost board widget (#177)", () => {
  it("shows each tracked question with its outcome, the engine via the API, and clickable citations", () => {
    render(<WonLostWidget />);
    const items = within(screen.getByRole("list", { name: "Won and lost questions" })).getAllByRole("listitem");
    expect(items.length).toBe(sampleWonLost("all").rows.length);
    for (const li of items) expect(within(li).getByTestId("engine-label").textContent).toContain("via the API");
    const links = screen.getAllByRole("link");
    expect(links.length).toBeGreaterThan(0);
    for (const a of links) expect(a.getAttribute("href")).toMatch(/^https:\/\/[a-z]+\.example\//);
    expect(document.body.textContent).toContain("You stopped being named");
    expect(document.body.textContent).toMatch(/won/i);
    expect(document.body.textContent).not.toMatch(/gemini/i);
  });

  it("shows the empty state when no question has a judged answer yet", () => {
    render(<WonLostWidget value={{ status: "ok", mode: "live", isSample: false, asOf: "2026-11-19T00:00:00.000Z", data: { rows: [], totals: ZERO_TOTALS } }} />);
    expect(screen.getByText("No judged answers yet")).toBeTruthy();
    expect(screen.queryByTestId("engine-label")).toBeNull();
  });

  it("is wired into the board", () => {
    render(<BoardWidget id="won-lost" />);
    expect(screen.getAllByTestId("engine-label").length).toBeGreaterThan(0);
  });
});
