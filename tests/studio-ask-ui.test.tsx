import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

let search = "";
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => "/studio",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { StudioHome } from "@/components/studio/StudioHome";
import { StudioHomeFromUrl } from "@/components/studio/StudioHomeFromUrl";
import { ASK_GROUPS, ASK_PROMPTS, STARTER_PROMPTS } from "@/lib/studio";
import { askFetch, statusFetch } from "./studio-ask-fake";

beforeAll(() => {
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
});
beforeEach(() => {
  search = "";
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const box = () => screen.getByRole("textbox", { name: "Your question" }) as HTMLTextAreaElement;
const ask = (text: string) => {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.keyDown(box(), { key: "Enter" });
};
const panel = () => screen.getByRole("complementary", { name: "Result" });
// Founder chat step 4: answer states live in the thread; only a drawn result opens the panel.
const log = () => screen.getByRole("log");

describe("studio home (H28)", () => {
  it("shows the three answerable chips plus What changed this week, and no Draft a doc", () => {
    render(<StudioHome />);
    const chips = screen.getByRole("group", { name: "Starter prompts" });
    for (const q of [ASK_PROMPTS.visibility, ASK_PROMPTS.share, ASK_PROMPTS.sentiment, "What changed this week"]) {
      expect(within(chips).getByRole("button", { name: q })).toBeTruthy();
    }
    expect(STARTER_PROMPTS).toHaveLength(4);
    expect(screen.queryByText(/Draft a doc/)).toBeNull();
  });

  it("links every group by intent id in a row that wraps (only the chip row scrolls)", () => {
    render(<StudioHome />);
    const row = screen.getByRole("navigation", { name: "You can also ask" });
    const links = within(row).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual(ASK_GROUPS.map((g) => `/studio?intent=${g.intentId}`));
    expect(row.className).toContain("flex-wrap");
    expect(row.className).not.toContain("overflow-x");
  });

  it("?intent= prefills the group's question without sending; an unknown id falls back to ?q=", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    search = "intent=sentiment";
    render(<StudioHomeFromUrl />);
    expect(box().value).toBe(ASK_GROUPS.find((g) => g.intentId === "sentiment")!.question);
    cleanup();
    search = "intent=nope&q=hello";
    render(<StudioHomeFromUrl />);
    expect(box().value).toBe("hello");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("asking from the home (H28)", () => {
  it("draws share with the fixed reply and follow-ups that prefill and never send", async () => {
    const fetchSpy = askFetch();
    vi.stubGlobal("fetch", fetchSpy);
    render(<StudioHome />);
    ask(ASK_PROMPTS.share);
    expect(await screen.findByText("[SAMPLE] Here is share of voice, 30 days.")).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(within(panel()).getByRole("heading", { level: 2 }).textContent).toBe("[SAMPLE] Share of voice, 30 days");
    expect(within(panel()).getAllByRole("listitem").length).toBeGreaterThanOrEqual(2);
    expect(within(panel()).queryByText("This result cannot be drawn yet.")).toBeNull();
    const follow = within(panel()).getByRole("group", { name: "Follow-up questions" });
    const chip = within(follow).queryAllByRole("button")[0];
    if (chip) {
      fireEvent.click(chip);
      expect(box().value.length).toBeGreaterThan(0);
    }
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("What changed this week shows can't answer with 3 closest chips and no agent prose", async () => {
    vi.stubGlobal("fetch", askFetch());
    render(<StudioHome />);
    fireEvent.click(screen.getByRole("button", { name: "What changed this week" }));
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(await within(log()).findByText("I can't answer that yet. These are the closest:")).toBeTruthy();
    expect(within(log()).getByRole("group", { name: "Closest questions" }).querySelectorAll("a, button")).toHaveLength(3);
    expect(within(log()).getByRole("link", { name: "Browse groups" })).toBeTruthy();
    expect(within(log()).queryByText(/Here is/)).toBeNull();
  });

  it("a rate limit is an alert with Try again held back", async () => {
    vi.stubGlobal("fetch", statusFetch(429));
    render(<StudioHome />);
    ask(ASK_PROMPTS.visibility);
    const alert = await within(log()).findByRole("alert");
    expect(alert.textContent).toContain("Too many requests. Try again in a minute.");
    expect((within(alert).getByRole("button", { name: "Try again" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("a server error is an alert, and Try again asks once more", async () => {
    const fetchSpy = statusFetch(500);
    vi.stubGlobal("fetch", fetchSpy);
    render(<StudioHome />);
    ask(ASK_PROMPTS.sentiment);
    const alert = await within(log()).findByRole("alert");
    expect(alert.textContent).toContain("Could not load this right now. Nothing was changed.");
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await within(log()).findByRole("alert");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("keeps the question out of logs, the URL and storage (canary)", async () => {
    const canary = "share of voice canary-7f3a9 for founder@example.com";
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m));
    const fetchSpy = askFetch();
    vi.stubGlobal("fetch", fetchSpy);
    render(<StudioHome />);
    ask(canary);
    await screen.findByText("[SAMPLE] Here is share of voice, 30 days.");
    expect(String(fetchSpy.mock.calls[0]![0])).toBe("/api/studio/ask");
    expect(window.location.href).not.toMatch(/canary|founder/);
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      expect(`${key}=${localStorage.getItem(key)}`).not.toMatch(/canary|founder/);
    }
    for (const spy of logs) expect(JSON.stringify(spy.mock.calls)).not.toMatch(/canary|founder/);
  });

  it("uses no fixed pixel widths over 375 in the home, the chat or the panel", async () => {
    vi.stubGlobal("fetch", askFetch());
    render(<StudioHome />);
    expect(document.body.innerHTML).not.toMatch(/(?:^|[ "])w-\[(?:[4-9]\d\d|\d{4,})px\]/);
    ask(ASK_PROMPTS.visibility);
    await within(await screen.findByRole("complementary", { name: "Result" })).findByRole("group", { name: "Follow-up questions" });
    expect(document.body.innerHTML).not.toMatch(/(?:^|[ "])w-\[(?:[4-9]\d\d|\d{4,})px\]/);
  });
});
