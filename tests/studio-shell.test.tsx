import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import StudioPage from "@/app/studio/page";
import { metadata } from "@/app/studio/layout";
import robots from "@/app/robots";
import { StudioShell } from "@/components/studio/StudioShell";
import { SAMPLE_PLAYGROUNDS, STARTER_PROMPTS } from "@/lib/studio";

let pathname = "/studio";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

beforeAll(() => {
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

function renderHome() {
  return render(
    <StudioShell>
      <StudioPage />
    </StudioShell>,
  );
}

describe("studio shell and home (UI1)", () => {
  it("renders exactly one h1 on /studio", () => {
    renderHome();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("What do you want to know?");
  });

  it("lists Ask, Plugins, Scheduled and the sample playgrounds as links, with aria-current on the active one", () => {
    renderHome();
    const nav = screen.getByRole("navigation", { name: "App" });
    const hrefOf = (name: string) => within(nav).getByRole("link", { name }).getAttribute("href");
    expect(hrefOf("Ask")).toBe("/studio");
    expect(hrefOf("Plugins")).toBe("/studio/plugins");
    expect(hrefOf("Scheduled")).toBe("/studio/scheduled");
    expect(hrefOf("AI claims")).toBe("/studio/claims");
    expect(hrefOf("AI gaps")).toBe("/studio/gaps");
    for (const row of SAMPLE_PLAYGROUNDS.rows.slice(0, 5)) {
      expect(within(nav).getByRole("link", { name: row.title }).getAttribute("href")).toBe(`/studio/p/${row.id}`);
    }
    expect(within(nav).getByRole("link", { name: "Ask" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("link", { name: "Plugins" }).getAttribute("aria-current")).toBeNull();
  });

  it("marks the plugins link current on /studio/plugins", () => {
    pathname = "/studio/plugins";
    renderHome();
    const nav = screen.getByRole("navigation", { name: "App" });
    expect(within(nav).getByRole("link", { name: "Plugins" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("link", { name: "Ask" }).getAttribute("aria-current")).toBeNull();
    pathname = "/studio";
  });

  it("renders the four starter prompts as chips and clicking one fills the textarea without sending", () => {
    renderHome();
    for (const p of STARTER_PROMPTS) expect(screen.getByRole("button", { name: p })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: STARTER_PROMPTS[1] }));
    const box = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(box.value).toBe(STARTER_PROMPTS[1]);
    expect(document.activeElement).toBe(box);
    expect(screen.queryByText(/not connected yet/i)).toBeNull();
  });

  it("Enter asks the route and opens a playground with one h1, Shift+Enter does not (H28)", async () => {
    const fetchSpy = vi.fn((_url: string, _init?: RequestInit) => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetchSpy);
    // The shell's Finish setup banner (B10) reads the first-run status on its own; count only the ask calls.
    const asks = () => fetchSpy.mock.calls.filter(([url]) => url !== "/api/projects/first-run");
    renderHome();
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "hello" } });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(asks()).toHaveLength(0);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("What do you want to know?");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByText("Building your chart...")).toBeTruthy();
    expect(asks()).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("complementary", { name: "Result" }).getAttribute("aria-busy")).toBe("true");
    vi.unstubAllGlobals();
  });

  it("disables attach and shows the sample badge and footer line", () => {
    renderHome();
    expect((screen.getByRole("button", { name: /attach/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByText("Sample data").length).toBeGreaterThan(0);
    expect(screen.getByText(/Connect real data in Plugins/)).toBeTruthy();
  });

  it("has a skip link to a focusable main landmark", () => {
    renderHome();
    expect(screen.getByRole("link", { name: "Skip to content" }).getAttribute("href")).toBe("#app-main");
    const main = screen.getByRole("main");
    expect(main.id).toBe("app-main");
    expect(main.getAttribute("tabindex")).toBe("-1");
  });

  it("Ctrl+K focuses the Ask link", () => {
    renderHome();
    fireEvent.keyDown(document, { key: "k", ctrlKey: true });
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Ask" }));
  });

  it("points at the unmodified azure logo file", () => {
    renderHome();
    const img = document.querySelector("img[src*='wisentry-logo-azure']");
    expect(img?.getAttribute("src")).toContain("/brand/wisentry-logo-azure.svg");
  });

  it("is noindex and disallowed in robots", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    const rule = robots().rules as { disallow: string | string[] };
    expect([rule.disallow].flat()).toEqual(expect.arrayContaining(["/dashboard", "/studio"]));
  });

  it("removes transitions and animation under prefers-reduced-motion", () => {
    const css = readFileSync("src/components/app/app-theme.css", "utf8");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*transition: none/);
    expect(css).toMatch(/animation: none/);
  });
});
