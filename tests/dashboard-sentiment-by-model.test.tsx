import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ANSWERS, type Answer } from "@/lib/dashboard/content";

vi.mock("@/components/dashboard/shell", () => ({ useDashFilters: () => ({ model: "all", range: 30 }) }));
vi.mock("@/components/dashboard/chrome", async (orig) => ({
  ...(await orig<object>()),
  FilterBar: () => null,
  PageHeader: () => null,
}));

import { SentimentView } from "@/components/dashboard/sentiment-view";

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

const mk = (id: string, model: Answer["model"], sentiment: Answer["sentiment"]): Answer => ({
  ...ANSWERS[0], id, model, sentiment,
});
const live = [mk("1", "chatgpt", "positive"), mk("2", "chatgpt", "negative"), mk("3", "chatgpt", "positive"), mk("4", "claude", "negative")];

describe("SentimentView sentiment by model", () => {
  it("derives per-model scores from live answers and shows an empty state for models without answers", () => {
    render(<SentimentView answers={live} isSample={false} />);
    const panel = screen.getByTestId("sentiment-by-model");
    expect(within(panel).getByTestId("sbm-chatgpt").textContent).toContain("67");
    expect(within(panel).getByTestId("sbm-claude").textContent).toContain("0");
    expect(within(panel).getByTestId("sbm-gemini").textContent).toContain("No answers yet");
    expect(within(panel).queryByText("Company")).toBeNull();
  });

  it("keeps the static company grid on the sample fallback", () => {
    render(<SentimentView answers={live} isSample={true} />);
    expect(screen.queryByTestId("sentiment-by-model")).toBeNull();
    expect(screen.getByText("Company")).toBeTruthy();
  });
});
