import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { metadata } from "@/app/studio/settings/page";
import { SettingsPage } from "@/components/studio/SettingsPage";
import { SidebarProvider } from "@/components/shadcn/sidebar";
import { StudioSidebar } from "@/components/studio/StudioSidebar";
import { MemoryItemSchema, SAMPLE_MEMORY, SAMPLE_USAGE, UsageSchema, WatchCountSchema } from "@/lib/studio";

vi.mock("next/navigation", () => ({ usePathname: () => "/studio/settings", useRouter: () => ({ push: vi.fn() }) }));
beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
});
beforeEach(() => vi.stubGlobal("fetch", failing()));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const failing = () => vi.fn(async () => Response.json({}, { status: 502 }));

describe("settings schemas (UI10)", () => {
  it("accepts the sample and rejects stray fields or negative counts", () => {
    expect(MemoryItemSchema.safeParse(SAMPLE_MEMORY.items[0]).success).toBe(true);
    expect(MemoryItemSchema.safeParse({ ...SAMPLE_MEMORY.items[0], secret: "x" }).success).toBe(false);
    expect(UsageSchema.safeParse(SAMPLE_USAGE.usage).success).toBe(true);
    expect(UsageSchema.safeParse({ ...SAMPLE_USAGE.usage, runs: -1 }).success).toBe(false);
    expect(WatchCountSchema.safeParse({ count: 2 }).success).toBe(true);
    expect(WatchCountSchema.safeParse({ count: -1 }).success).toBe(false);
    expect(WatchCountSchema.safeParse({ count: 2, url: "x" }).success).toBe(false);
  });
  it("usage holds counts only, no money", () => {
    expect(JSON.stringify(SAMPLE_USAGE)).not.toMatch(/\$|usd|cost|price/i);
  });
});

describe("studio settings page (UI10)", () => {
  it("has one h1, the Sample badge and reads only the watch count, the spend (H22) and the decision log (H13)", () => {
    const f = failing();
    vi.stubGlobal("fetch", f);
    render(<SettingsPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getAllByText("Sample data").length).toBeGreaterThan(0);
    expect(f.mock.calls.map((c) => (c as unknown[])[0]).sort()).toEqual(["/api/studio/memory", "/api/studio/page-watches", "/api/studio/usage"]);
  });
  it("shows the live watch count with the cap placeholder", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ count: 7 })));
    const { container } = render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText(/^7 watches/)).toBeTruthy());
    expect(screen.getByText(/\[PLACEHOLDER: watch cap, founder decision\]/)).toBeTruthy();
    expect(screen.queryByText("3 of 5")).toBeNull();
    expect(container.textContent).not.toContain("$");
  });
  it("falls back to the sample value when the count cannot load", async () => {
    const f = failing();
    vi.stubGlobal("fetch", f);
    render(<SettingsPage />);
    await waitFor(() => expect(f).toHaveBeenCalled());
    expect(screen.getByText(/^3 of 5/)).toBeTruthy();
    expect(screen.getByText(/\[PLACEHOLDER: watch cap, founder decision\]/)).toBeTruthy();
  });
  it("falls back when the body has a stray field or the fetch throws", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ count: 7, url: "https://x.example" })));
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText(/^3 of 5/)).toBeTruthy());
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down"); }));
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByText(/^3 of 5/)).toBeTruthy());
  });
  it("lists memory items and removes one from the view", () => {
    render(<SettingsPage />);
    const list = screen.getByRole("list", { name: /what wisentry remembers/i });
    expect(within(list).getAllByRole("listitem")).toHaveLength(SAMPLE_MEMORY.items.length);
    fireEvent.click(within(list).getAllByRole("button", { name: /^Remove/ })[0]!);
    expect(within(list).getAllByRole("listitem")).toHaveLength(SAMPLE_MEMORY.items.length - 1);
    expect(screen.getByText(/\[PLACEHOLDER: memory upstream route\]/)).toBeTruthy();
  });
  it("shows usage counts without a dollar sign", () => {
    vi.stubGlobal("fetch", failing());
    const { container } = render(<SettingsPage />);
    expect(screen.getByText(/\[PLACEHOLDER: usage upstream route\]/)).toBeTruthy();
    expect(screen.getByText("Runs this month")).toBeTruthy();
    expect(container.textContent).not.toContain("$");
  });
  it("shows notifications as a visible disabled section", () => {
    render(<SettingsPage />);
    expect(screen.getByRole("heading", { name: "Notifications" })).toBeTruthy();
    expect(screen.getByText("[PLACEHOLDER: notifications settings wait for a founder decision]")).toBeTruthy();
    for (const c of screen.getAllByRole("checkbox")) expect((c as HTMLInputElement).disabled).toBe(true);
  });
  it("is noindex and in the sidebar, current on /studio/settings", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    render(
      <SidebarProvider>
        <StudioSidebar />
      </SidebarProvider>,
    );
    const link = screen.getByRole("link", { name: "Settings" });
    expect(link.getAttribute("href")).toBe("/studio/settings");
    expect(link.getAttribute("aria-current")).toBe("page");
  });
});
