import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/studio/p/x",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { ClassViewProvider } from "@/components/studio/class-view";
import { PlaygroundView } from "@/components/studio/PlaygroundView";
import { WIDGET_IDS } from "@/lib/dashboard/widget-registry";
import { SAMPLE_PLAYGROUND } from "@/lib/studio";
import type { ClassView } from "@/lib/studio/classes";
import { NEW_PLAYGROUND } from "@/lib/studio/sample";
import { chunksFetch, statusFetch, visualiseFetch } from "./studio-ask-fake";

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

const item = SAMPLE_PLAYGROUND.panelItems[0]!;
const log = () => screen.getByRole("log", { name: "Conversation" });
const box = () => screen.getByRole("textbox", { name: "Your question" }) as HTMLTextAreaElement;
const ask = (text: string) => {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
};

/** A stream that sends `start` and then waits, until the request is aborted. */
function heldFetch() {
  return vi.fn(async (_url: unknown, init?: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ type: "start", messageId: "ask_held" })}\n\n`));
        init?.signal?.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")));
      },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" } });
  });
}

describe("playground chat (founder chat step 4)", () => {
  it("streams a visualise answer into the thread: the fixed reply line, a result card, and the panel opens", async () => {
    const fetchSpy = visualiseFetch({ widgetId: "share" }, { status: "ok", item });
    vi.stubGlobal("fetch", fetchSpy);
    render(<PlaygroundView playground={NEW_PLAYGROUND} />);
    ask("Chart my share of voice");
    expect(await within(log()).findByText("[SAMPLE] Here is share of voice, 30 days.")).toBeTruthy();
    expect(within(log()).getByText("Chart my share of voice")).toBeTruthy();
    expect(within(log()).getByRole("button", { name: /Share of voice, 30 days/ })).toBeTruthy();
    const panel = await screen.findByRole("complementary", { name: "Result" });
    expect(within(panel).getByRole("heading", { level: 2 }).textContent).toBe(item.title);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchSpy.mock.calls[0]![1]?.body))).toStrictEqual({ text: "Chart my share of voice" });
  });

  it("holds the composer while an answer streams, and Stop ends it", async () => {
    vi.stubGlobal("fetch", heldFetch());
    render(<PlaygroundView playground={NEW_PLAYGROUND} />);
    ask("Chart my share of voice");
    const stopButton = await screen.findByRole("button", { name: "Stop answering" });
    expect(box().disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    expect(log().getAttribute("aria-busy")).toBe("true");
    expect(within(log()).getByText("Building your chart...")).toBeTruthy();
    fireEvent.click(stopButton);
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeTruthy());
    expect(box().disabled).toBe(false);
    expect(log().getAttribute("aria-busy")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the class state when the server answers not_in_class for a widget the class hides", async () => {
    // The class check runs on the server now (so the miss is counted): the browser sends the ask and draws the reply.
    const fetchSpy = visualiseFetch({}, { status: "error", code: "not_in_class" });
    vi.stubGlobal("fetch", fetchSpy);
    const b2b: ClassView = {
      class: "b2b", packRef: "b2b@1", audienceNoun: "buyers", briefRerun: false,
      widgets: WIDGET_IDS.filter((id) => id !== "persona-cards" && id !== "citation-reddit"), chips: ["visibility", "share", "sentiment"],
    };
    render(<ClassViewProvider initial={b2b}><PlaygroundView playground={NEW_PLAYGROUND} /></ClassViewProvider>);
    ask("Who are my customers?");
    expect(await within(log()).findByText(/This view is not part of your project's class/)).toBeTruthy();
    expect(within(log()).getByText("Who are my customers?")).toBeTruthy();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("a 429 is the rate-limit alert in the thread, never the response body", async () => {
    vi.stubGlobal("fetch", statusFetch(429));
    render(<PlaygroundView playground={NEW_PLAYGROUND} />);
    ask("Chart my share of voice");
    const alert = await within(log()).findByRole("alert");
    expect(alert.textContent).toContain("Too many requests. Try again in a minute.");
    expect(document.body.textContent).not.toContain('{"error"');
    expect(screen.queryByRole("complementary", { name: "Result" })).toBeNull();
  });

  it("never renders assistant text or a tool's error text (no agent prose, #158 D8.6)", async () => {
    vi.stubGlobal(
      "fetch",
      chunksFetch([
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: "AGENT-PROSE says buy now" },
        { type: "text-end", id: "t1" },
        { type: "tool-input-available", toolCallId: "vis_1", toolName: "visualise", input: { widgetId: "share" } },
        { type: "tool-output-error", toolCallId: "vis_1", errorText: "SECRET stack trace" },
      ]),
    );
    render(<PlaygroundView playground={NEW_PLAYGROUND} />);
    ask("Chart my share of voice");
    expect(await within(log()).findByText("Building the chart did not finish. The answer below leaves it out.")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/AGENT-PROSE|SECRET/);
  });

  it("a stopped answer says so in the thread, as a status with no Try again", async () => {
    vi.stubGlobal("fetch", heldFetch());
    render(<PlaygroundView playground={NEW_PLAYGROUND} />);
    ask("Chart my share of voice");
    fireEvent.click(await screen.findByRole("button", { name: "Stop answering" }));
    expect(await within(log()).findByText("Stopped. Nothing was checked.")).toBeTruthy();
    expect(within(log()).queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Try again after a mid-stream failure resends the founder's turn, not the half answer", async () => {
    const failing = chunksFetch([
      { type: "data-answer-progress", id: "progress", data: { step: "search" } },
      { type: "error", errorText: "SECRET upstream" },
    ]);
    const ok = visualiseFetch({ widgetId: "share" }, { status: "ok", item });
    const fetchSpy = vi.fn(async (url: string | URL | Request, init?: RequestInit) =>
      (fetchSpy.mock.calls.length === 1 ? failing : ok)(url, init),
    );
    vi.stubGlobal("fetch", fetchSpy);
    render(<PlaygroundView playground={NEW_PLAYGROUND} />);
    ask("Chart my share of voice");
    fireEvent.click(await within(log()).findByRole("button", { name: "Try again" }));
    expect(await within(log()).findByText("[SAMPLE] Here is share of voice, 30 days.")).toBeTruthy();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetchSpy.mock.calls[1]![1]?.body))).toStrictEqual({ text: "Chart my share of voice" });
    expect(within(log()).queryByRole("alert")).toBeNull();
    expect(document.body.textContent).not.toContain("SECRET");
  });
});
