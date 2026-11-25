import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ClassViewProvider, ClassViewSync, loadClassView } from "@/components/studio/class-view";
import { PlaygroundView } from "@/components/studio/PlaygroundView";
import { StudioHome } from "@/components/studio/StudioHome";
import { StudioShell } from "@/components/studio/StudioShell";
import { WIDGET_IDS } from "@/lib/dashboard/widget-registry";
import type { ClassView } from "@/lib/studio/classes";
import { NEW_PLAYGROUND } from "@/lib/studio/sample";
import { sampleSource } from "@/lib/dashboard/source/sample";
import { handleAsk } from "@/server/studio/ask";
import { sameOriginInit } from "./studio-ask-fake";

vi.mock("server-only", () => ({}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/studio",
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
    matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** C5: Studio narrows chips, groups and answers by the project's class view (fixed views here; no network). */
const HIDDEN = ["persona-cards", "citation-reddit"];
const b2b: ClassView = {
  class: "b2b", packRef: "b2b@1", audienceNoun: "buyers", briefRerun: false,
  widgets: WIDGET_IDS.filter((id) => !HIDDEN.includes(id)), chips: ["visibility", "share", "sentiment"],
};
const groups = () => within(screen.getByRole("navigation", { name: "You can also ask" })).getAllByRole("link").map((a) => a.textContent);

describe("studio class filter", () => {
  it("with no class view the home shows every group (today's behaviour) and fetches nothing", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    render(<StudioShell><StudioHome /></StudioShell>);
    expect(groups()).toContain("Who are my customers?");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a b2b view drops the customers group and keeps the starter chips", () => {
    render(<StudioShell><ClassViewProvider initial={b2b}><StudioHome /></ClassViewProvider></StudioShell>);
    expect(groups()).not.toContain("Who are my customers?");
    expect(within(screen.getByRole("group", { name: "Starter prompts" })).getAllByRole("button")).toHaveLength(4);
  });

  it("a chip the pack drops is not offered", () => {
    render(<StudioShell><ClassViewProvider initial={{ ...b2b, chips: ["visibility", "share"] }}><StudioHome /></ClassViewProvider></StudioShell>);
    const chips = within(screen.getByRole("group", { name: "Starter prompts" })).getAllByRole("button").map((b) => b.textContent);
    expect(chips).not.toContain("How do AI answers talk about me?");
  });

  it("a question for a hidden widget makes one ask call, the server answers not_in_class, and the closest skip hidden widgets", async () => {
    // The real ask handler with the same b2b view on the server side (the C5 check moved off the browser). No network.
    const fetchSpy = vi.fn(async (url: string | URL | Request, init?: RequestInit) =>
      handleAsk(new Request(new URL(String(url), "http://localhost"), sameOriginInit(init)), {
        env: { DEPLOY_ENV: "development" }, limiter: { hit: () => true }, sourceFor: () => sampleSource, classView: async () => b2b,
      }));
    vi.stubGlobal("fetch", fetchSpy);
    render(<StudioShell><ClassViewProvider initial={b2b}><PlaygroundView playground={NEW_PLAYGROUND} firstQuestion="Who are my customers?" /></ClassViewProvider></StudioShell>);
    const state = await screen.findByText(/This view is not part of your project's class \(Businesses \(B2B\)\)/);
    expect(state).toBeTruthy();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]![0])).toContain("/api/studio/ask");
    expect(screen.queryByText(/Persona cards/)).toBeNull();
    expect(screen.getByRole("link", { name: "Business class settings" }).getAttribute("href")).toBe("/studio/settings");
  });

  it("ClassViewSync reads the gateway only when live and applies a checked view", async () => {
    const fetchSpy = vi.fn(async () => Response.json(b2b));
    vi.stubGlobal("fetch", fetchSpy);
    render(<StudioShell classSync={<ClassViewSync live={false} />}><StudioHome /></StudioShell>);
    expect(fetchSpy).not.toHaveBeenCalled();
    cleanup();
    render(<StudioShell classSync={<ClassViewSync live />}><StudioHome /></StudioShell>);
    await waitFor(() => expect(groups()).not.toContain("Who are my customers?"));
    expect(fetchSpy).toHaveBeenCalledWith("/api/projects/class", { cache: "no-store" });
  });

  it("a failed or bad reply keeps the view null", async () => {
    expect(await loadClassView((async () => Response.json({ ...b2b, extra: 1 })) as unknown as typeof fetch)).toBeNull();
    expect(await loadClassView((async () => new Response("x", { status: 502 })) as unknown as typeof fetch)).toBeNull();
    expect(await loadClassView((async () => { throw new Error("down"); }) as unknown as typeof fetch)).toBeNull();
    expect(await loadClassView((async () => Response.json(b2b)) as unknown as typeof fetch)).toEqual(b2b);
  });

  it("sending still works for an allowed question", async () => {
    const fetchSpy = vi.fn(async () => new Response("x", { status: 502 }));
    vi.stubGlobal("fetch", fetchSpy);
    render(<StudioShell><ClassViewProvider initial={b2b}><PlaygroundView playground={NEW_PLAYGROUND} /></ClassViewProvider></StudioShell>);
    const box = screen.getByRole("textbox", { name: "Your question" });
    fireEvent.change(box, { target: { value: "Chart my share of voice" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
  });
});
