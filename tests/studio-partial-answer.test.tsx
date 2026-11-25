import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/studio/p/x",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
}));

import { AnswerState } from "@/components/studio/AnswerStates";
import { PlaygroundView } from "@/components/studio/PlaygroundView";
import { WIDGET_REGISTRY } from "@/lib/dashboard/widget-registry";
import { ASK_PROMPTS, SAMPLE_PLAYGROUND } from "@/lib/studio";
import { NOT_YET } from "@/lib/studio/partial";
import type { VisualisePart } from "@/lib/studio/types";
import { visualiseFetch } from "./studio-ask-fake";

const item = SAMPLE_PLAYGROUND.panelItems[0]!;
const okPart: VisualisePart = {
  type: "tool-visualise", toolCallId: "vis_1", state: "output-available", input: { widgetId: "share" }, output: { status: "ok", item },
};

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const why = NOT_YET.find((t) => t.id === "why")!;
const revenue = NOT_YET.find((t) => t.id === "revenue")!;

describe("partial answer state (#177 Q17)", () => {
  const show = (onOpen = vi.fn(), onAsk = vi.fn()) =>
    render(
      <AnswerState
        kind="partial"
        closest={["share", "visibility", "fanout", "sentiment"]}
        onAsk={onAsk}
        partial={{ title: item.title, widgetId: "share", missing: [why, revenue], onOpen }}
      />,
    );

  it("reads as a status, in order: the lead line, the answered result, each missing part, then You can also ask", () => {
    show();
    const box = screen.getByRole("status");
    const text = box.textContent ?? "";
    const at = (s: string) => {
      const i = text.indexOf(s);
      expect(i, s).toBeGreaterThanOrEqual(0);
      return i;
    };
    const order = [at("I can answer part of this."), at(item.title), at("Open result"), at(why.name), at(revenue.name), at("You can also ask")];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text).toContain(why.note);
    expect(text).toContain(revenue.note);
  });

  it("names each missing part in a list", () => {
    show();
    const list = screen.getByRole("list", { name: "Not answered yet" });
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      `${why.name}: ${why.note}`,
      `${revenue.name}: ${revenue.note}`,
    ]);
  });

  it("Open result opens the answered result", () => {
    const onOpen = vi.fn();
    show(onOpen);
    fireEvent.click(screen.getByRole("button", { name: "Open result" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("offers up to 3 chips from closest, without the answered widget", () => {
    const onAsk = vi.fn();
    show(vi.fn(), onAsk);
    const group = screen.getByRole("group", { name: "You can also ask" });
    expect(within(group).queryByRole("button", { name: WIDGET_REGISTRY.share.title })).toBeNull();
    fireEvent.click(within(group).getByRole("button", { name: WIDGET_REGISTRY.visibility.title }));
    expect(onAsk).toHaveBeenCalledWith(ASK_PROMPTS.visibility);
    expect(within(group).getByRole("link", { name: /Opens in dashboard/ })).toBeTruthy();
    expect(within(group).getAllByRole("button").length + within(group).getAllByRole("link").length).toBe(3);
  });
});

describe("playground wiring (#177 Q17)", () => {
  const view = () => render(<PlaygroundView playground={SAMPLE_PLAYGROUND} />);
  const ask = (text: string) => {
    fireEvent.change(screen.getByRole("textbox", { name: "Your question" }), { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
  };

  it("shows the partial state when the question asks for something it cannot answer, and Open result draws the answer", async () => {
    vi.stubGlobal("fetch", visualiseFetch(okPart.input, okPart.output));
    view();
    ask("Why does AI recommend Competitor X over us?");
    const status = await screen.findByText("I can answer part of this.");
    // Founder chat step 4: the partial state is in the thread; the panel stays shut until Open result.
    const log = screen.getByRole("log");
    expect(within(log).getByText(why.name, { exact: false })).toBeTruthy();
    expect(within(log).queryByText(revenue.name, { exact: false })).toBeNull();
    expect(status).toBeTruthy();
    expect(screen.queryByRole("complementary", { name: "Result" })).toBeNull();
    fireEvent.click(within(log).getByRole("button", { name: "Open result" }));
    const panel = await screen.findByRole("complementary", { name: "Result" });
    expect(within(panel).getAllByText(item.title, { exact: false }).length).toBeGreaterThan(0);
  });

  it("still opens the result straight away when nothing is missing", async () => {
    vi.stubGlobal("fetch", visualiseFetch(okPart.input, okPart.output));
    view();
    ask("Chart my share of voice");
    await waitFor(() => expect(screen.getAllByRole("button", { name: /Share of voice, 30 days/ }).length).toBe(2));
    expect(screen.queryByText("I can answer part of this.")).toBeNull();
  });

  it("keeps the can't-answer state when nothing could be answered", async () => {
    // A fake visualise output: the stream is fixed. No route, no network, no model.
    vi.stubGlobal("fetch", visualiseFetch({}, { status: "error", code: "unknown_widget" }));
    view();
    ask("Why is my revenue down?");
    expect(await screen.findByText("I can't answer that yet. These are the closest:")).toBeTruthy();
    expect(screen.queryByText("I can answer part of this.")).toBeNull();
  });
});
