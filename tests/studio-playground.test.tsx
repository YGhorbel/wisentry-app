import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import PlaygroundPage, { generateStaticParams, metadata } from "@/app/studio/p/[id]/page";
import { PlaygroundView } from "@/components/studio/PlaygroundView";
import { StudioShell } from "@/components/studio/StudioShell";
import { SAMPLE_PLAYGROUND } from "@/lib/studio";
import { askFetch } from "./studio-ask-fake";

vi.mock("server-only", () => ({}));

const notFound = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});
vi.mock("next/navigation", () => ({
  usePathname: () => "/studio/p/" + SAMPLE_PLAYGROUND.id,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  notFound: () => notFound(),
}));

let mobile = false;
beforeAll(() => {
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({
    matches: mobile && query.includes("max-width"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
beforeEach(() => {
  mobile = false;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const view = () =>
  render(
    <StudioShell>
      <PlaygroundView playground={SAMPLE_PLAYGROUND} />
    </StudioShell>,
  );
const card = () => screen.getByRole("button", { name: /Share of voice, 30 days/ });

describe("studio playground (UI3)", () => {
  it("keeps the playground route out of search indexes", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("renders the sample messages, one result card and exactly one h1 with the title", () => {
    view();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(SAMPLE_PLAYGROUND.title);
    const log = screen.getByRole("log");
    for (const m of SAMPLE_PLAYGROUND.messages) expect(within(log).getByText(m.text)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Share of voice, 30 days/ })).toHaveLength(1);
    expect(screen.getAllByText("Sample data").length).toBeGreaterThan(0);
  });

  it("the page resolves a sample id and gives 404 for an unknown one", async () => {
    expect(generateStaticParams()).toContainEqual({ id: SAMPLE_PLAYGROUND.id });
    const ok = await PlaygroundPage({ params: Promise.resolve({ id: SAMPLE_PLAYGROUND.id }) });
    expect(ok).toBeTruthy();
    await expect(PlaygroundPage({ params: Promise.resolve({ id: "nope" }) })).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });

  it("opens the panel with the widget, source label and refreshed time; Esc closes it and returns focus to the card", () => {
    view();
    expect(screen.queryByRole("complementary", { name: "Result" })).toBeNull();
    fireEvent.click(card());
    expect(card().getAttribute("aria-expanded")).toBe("true");
    const panel = screen.getByRole("complementary", { name: "Result" });
    expect(within(panel).getByRole("heading", { level: 2 }).textContent).toContain("Share of voice, 30 days");
    expect(within(panel).getByText(/\[SAMPLE\] example visibility runs/)).toBeTruthy();
    expect(within(panel).getByText("[SAMPLE] Competitor A")).toBeTruthy();
    const time = panel.querySelector("time");
    expect(time?.getAttribute("datetime")).toBe("2026-11-17T07:00:00.000Z");
    expect(within(panel).getByText("Sample data")).toBeTruthy();
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(screen.queryByRole("complementary", { name: "Result" })).toBeNull();
    expect(card().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(card());
  });

  it("keeps Save and Schedule disabled with a Coming later hint", () => {
    view();
    fireEvent.click(card());
    const panel = screen.getByRole("complementary", { name: "Result" });
    for (const name of ["Save", "Schedule"]) {
      expect((within(panel).getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
    }
    expect(within(panel).getAllByText("Coming later").length).toBeGreaterThan(0);
  });
});

describe("pin to board (UI8)", () => {
  const other: typeof SAMPLE_PLAYGROUND = {
    ...SAMPLE_PLAYGROUND,
    panelItems: SAMPLE_PLAYGROUND.panelItems.map((p) => ({ ...p, widgetId: "fanout" as const })),
    messages: SAMPLE_PLAYGROUND.messages.map((m) => ({ ...m, resultCards: m.resultCards.map((c) => ({ ...c, widgetId: "fanout" as const })) })),
  };
  const open = (playground = other) => {
    render(
      <StudioShell>
        <PlaygroundView playground={playground} />
      </StudioShell>,
    );
    fireEvent.click(card());
    return screen.getByRole("complementary", { name: "Result" });
  };
  beforeEach(() => localStorage.clear());

  it("pins the result to the board, says so, labels it a local preview and shows the placeholder", () => {
    const panel = open();
    const pin = within(panel).getByRole("button", { name: "Pin to board" }) as HTMLButtonElement;
    expect(pin.disabled).toBe(false);
    expect(within(panel).getByText(/\[PLACEHOLDER: board pin upstream route\]/)).toBeTruthy();
    expect(within(panel).getByText(/Local preview/)).toBeTruthy();
    fireEvent.click(pin);
    expect(within(panel).getByText(/Pinned to your board/)).toBeTruthy();
    expect((within(panel).getByRole("button", { name: "Pinned" }) as HTMLButtonElement).disabled).toBe(true);
    expect(localStorage.getItem("wisentry.dash.myBoard.v4")).toContain("fanout");
  });

  it("pins share on a fresh browser, whose board starts empty (H27 AF2)", () => {
    const panel = open(SAMPLE_PLAYGROUND);
    fireEvent.click(within(panel).getByRole("button", { name: "Pin to board" }));
    expect(within(panel).getByRole("status").textContent).toContain("Pinned to your board");
  });

  it("says already on board for a widget the board has, and makes no fetch call", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    localStorage.setItem(
      "wisentry.dash.myBoard.v4",
      JSON.stringify({ version: 4, seeded: true, items: [{ i: "share", x: 0, y: 0, w: 6, h: 6 }] }),
    );
    const panel = open(SAMPLE_PLAYGROUND);
    fireEvent.click(within(panel).getByRole("button", { name: "Pin to board" }));
    expect(within(panel).getByRole("status").textContent).toContain("Already on your board");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("shows a visible error when storage fails", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const panel = open();
    fireEvent.click(within(panel).getByRole("button", { name: "Pin to board" }));
    expect(within(panel).getByRole("alert").textContent).toContain("Could not pin");
    vi.restoreAllMocks();
  });
});

describe("studio playground (UI3) continued", () => {
  it("sending asks our own route and appends the fixed reply with a new result card (H28)", async () => {
    const fetchSpy = askFetch();
    vi.stubGlobal("fetch", fetchSpy);
    view();
    const box = screen.getByRole("textbox", { name: "Your question" });
    fireEvent.change(box, { target: { value: "Chart my share of voice" } });
    fireEvent.keyDown(box, { key: "Enter" });
    const log = screen.getByRole("log");
    expect(within(log).getByText("Chart my share of voice")).toBeTruthy();
    expect((box as HTMLTextAreaElement).value).toBe("");
    expect(await within(log).findByText("[SAMPLE] Here is share of voice, 30 days.")).toBeTruthy();
    expect(fetchSpy).toHaveBeenCalledWith("/api/studio/ask", expect.objectContaining({ method: "POST" }));
    expect(screen.getAllByRole("button", { name: /Share of voice, 30 days/ })).toHaveLength(2);
  });

  it("on a 375px screen the panel is a full-screen sheet with Back to chat", async () => {
    mobile = true;
    view();
    fireEvent.click(card());
    const back = await screen.findByRole("button", { name: "Back to chat" });
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByRole("complementary", { name: "Result" })).toBeNull();
    await act(async () => {
      fireEvent.click(back);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("uses no slide classes on the panel and the stylesheet drops motion for reduced-motion users", () => {
    view();
    fireEvent.click(card());
    const panel = screen.getByRole("complementary", { name: "Result" });
    expect(panel.className).not.toMatch(/translate|slide|animate/);
    expect(readFileSync("src/components/studio/studio.css", "utf8")).toMatch(/prefers-reduced-motion: reduce[\s\S]*transition: none/);
  });

  it("uses no fixed pixel widths over 375 in the chat or panel", () => {
    view();
    fireEvent.click(card());
    expect(document.body.innerHTML).not.toMatch(/(?:^|[ "])w-\[(?:[4-9]\d\d|\d{4,})px\]/);
  });
});
