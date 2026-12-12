import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { WidgetShell } from "@/components/dashboard/widget-shell";
import { StudioHomeFromUrl } from "@/components/studio/StudioHomeFromUrl";
import { askHref, askQuestionFor } from "@/lib/dashboard/ask";
import { WIDGET_IDS, WIDGET_REGISTRY, type WidgetId } from "@/lib/dashboard/widget-registry";
import { matchIntent, INTENTS } from "@/lib/studio/intents";
import { cleanPrefill, MAX_PREFILL } from "@/lib/studio/prefill";
import { ASK_PROMPTS } from "@/lib/studio/sample";
import { isShowable } from "@/lib/studio/showable";

// B10 of the app redesign (issue #246, journey step 8 and N1): every Board widget gets "Ask about this", which opens
// Studio with the question prefilled (never sent), and Studio reads `?q=`.
let search = "";
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

beforeAll(() => {
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

/** The widget the group's lead question answers, so a group fallback still lands on the right Studio answer. */
function leadWidgetOf(id: WidgetId): WidgetId | undefined {
  const group = WIDGET_REGISTRY[id].group;
  return INTENTS.find((i) => i.lead && WIDGET_REGISTRY[i.widgetId].group === group)?.widgetId;
}

describe("Ask about this: the question per widget", () => {
  it("widgets Studio can draw ask our own fixed question for them", () => {
    for (const id of WIDGET_IDS) if (isShowable(id)) expect(askQuestionFor(id)).toBe(ASK_PROMPTS[id]);
  });

  it("every widget's question routes to that widget, or to its group's lead widget", () => {
    for (const id of WIDGET_IDS) {
      const q = askQuestionFor(id);
      expect(q.length, id).toBeGreaterThan(0);
      expect(q.length, id).toBeLessThanOrEqual(MAX_PREFILL);
      const routed = matchIntent(q)?.widgetId;
      expect([id, leadWidgetOf(id)], `${id}: "${q}" routed to ${routed}`).toContain(routed);
    }
  });

  it("puts other widget titles mid-sentence, keeping acronyms", () => {
    expect(askQuestionFor("responses")).toBe("Tell me about responses");
    expect(askQuestionFor("kpis")).toBe("Tell me about KPI cards");
    expect(askQuestionFor("sov-leaderboard")).toBe("Tell me about SoV leaderboard");
  });

  it("links to /studio?q= and survives the prefill cleaning unchanged", () => {
    for (const id of WIDGET_IDS) {
      const url = new URL(askHref(id), "https://app.test");
      expect(url.pathname).toBe("/studio");
      expect(cleanPrefill(url.searchParams.get("q"))).toBe(askQuestionFor(id));
    }
  });
});

describe("Ask about this: the widget header", () => {
  it("shows a link to Studio with the widget's question when the board is not being edited", () => {
    render(
      <WidgetShell id="visibility" editing={false} limit={null}>
        <p>body</p>
      </WidgetShell>,
    );
    const link = screen.getByRole("link", { name: "Ask about this: Visibility by brand" });
    expect(link.getAttribute("href")).toBe(askHref("visibility"));
    expect(link.getAttribute("data-slot")).toBe("button");
    expect(link.textContent).toContain("Ask about this");
  });

  it("hides it in edit mode, where the header holds the move and remove controls", () => {
    render(
      <WidgetShell id="visibility" editing limit={null} onRemove={() => {}}>
        <p>body</p>
      </WidgetShell>,
    );
    expect(screen.queryByRole("link", { name: /Ask about this/ })).toBeNull();
  });

  it("opens Studio with the composer prefilled from the link, without sending", () => {
    for (const id of ["visibility", "citations", "seo-devices"] as const) {
      search = new URL(askHref(id), "https://app.test").search.slice(1);
      render(<StudioHomeFromUrl />);
      expect((screen.getByLabelText("Your question") as HTMLTextAreaElement).value).toBe(askQuestionFor(id));
      expect(screen.queryByRole("status")).toBeNull();
      cleanup();
    }
  });
});
