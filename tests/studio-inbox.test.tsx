import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { metadata } from "@/app/studio/inbox/page";
import { InboxBadge } from "@/components/studio/InboxBadge";
import { InboxPage } from "@/components/studio/InboxPage";
import { SidebarProvider } from "@/components/shadcn/sidebar";
import { StudioSidebar } from "@/components/studio/StudioSidebar";
import { SAMPLE_INBOX, openInboxCount } from "@/lib/studio";

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({ usePathname: () => "/studio/inbox", useRouter: () => ({ push: vi.fn() }) }));

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const reply = (status: number, body: unknown = {}) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
const stub = (f: ReturnType<typeof vi.fn>) => vi.stubGlobal("fetch", f);
const decided = { ...SAMPLE_INBOX.items[0]!, id: "inb_zzzzzzzzzz0123456789", status: "approved" as const, decidedAt: "2026-11-17T09:00:00.000Z" };
const BADGE = "[data-slot=sidebar-menu-badge]";

describe("studio inbox page (UI6)", () => {
  it("shows labelled sample items, one h1, no fetch, when not live", () => {
    const f = reply(200);
    stub(f);
    render(<InboxPage live={false} />);
    expect(f).not.toHaveBeenCalled();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Inbox");
    expect(screen.getAllByText("Sample data").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("listitem")).toHaveLength(SAMPLE_INBOX.items.length);
    expect(screen.getAllByText("Approve the cost of this run").length).toBeGreaterThan(0);
  });
  it("shows busy skeletons while loading", () => {
    stub(vi.fn(() => new Promise(() => {})));
    render(<InboxPage live />);
    expect(screen.getAllByLabelText("Loading").length).toBeGreaterThan(0);
    cleanup();
    render(<InboxPage />);
    expect(screen.getAllByLabelText("Loading").length).toBeGreaterThan(0);
  });
  it("loads live items, shows the Live badge, and offers answers only on the open item", async () => {
    const f = reply(200, { items: [SAMPLE_INBOX.items[0], decided] });
    stub(f);
    render(<InboxPage live />);
    expect(await screen.findAllByRole("listitem")).toHaveLength(2);
    expect(f).toHaveBeenCalledWith("/api/studio/inbox", expect.anything());
    expect(screen.getByText(/^Live/)).toBeTruthy();
    expect(screen.queryByText("Sample data")).toBeNull();
    expect(screen.getAllByRole("button", { name: /approve|decline|dismiss/i }).map((b) => b.textContent)).toEqual(["Approve", "Decline"]);
    expect(screen.getByText("Approved")).toBeTruthy();
    expect(screen.queryByText(/\[PLACEHOLDER: approve and decline/)).toBeNull();
  });
  it("shows the empty state", async () => {
    stub(reply(200, { items: [] }));
    render(<InboxPage live />);
    expect(await screen.findByText("Nothing waiting")).toBeTruthy();
  });
  it("shows an error state with retry", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 502 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    stub(f);
    render(<InboxPage live />);
    expect(await screen.findByText("This list is unavailable right now")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Nothing waiting")).toBeTruthy();
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("maps a malformed body to the bad-data state", async () => {
    stub(reply(200, { items: [{ id: "x" }] }));
    render(<InboxPage live />);
    expect(await screen.findByText("This data could not be read")).toBeTruthy();
  });
  it("route page is noindex", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});

describe("inbox badge (UI6)", () => {
  it("shows the count of open items when live", async () => {
    stub(reply(200, { items: [SAMPLE_INBOX.items[0], SAMPLE_INBOX.items[1], decided] }));
    render(<SidebarProvider><InboxBadge live /></SidebarProvider>);
    const n = openInboxCount(SAMPLE_INBOX.items.slice(0, 2));
    const badge = await screen.findByLabelText(`${n} waiting`);
    expect(badge.textContent).toBe(String(n));
  });
  it("renders nothing when not live, on error, or when nothing is open", async () => {
    const f = reply(200);
    stub(f);
    const a = render(<SidebarProvider><InboxBadge live={false} /></SidebarProvider>);
    expect(f).not.toHaveBeenCalled();
    expect(a.container.querySelector(BADGE)).toBeNull();
    cleanup();
    stub(reply(502));
    const b = render(<SidebarProvider><InboxBadge live /></SidebarProvider>);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(b.container.querySelector(BADGE)).toBeNull();
    cleanup();
    stub(reply(200, { items: [decided] }));
    const c = render(<SidebarProvider><InboxBadge live /></SidebarProvider>);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(c.container.querySelector(BADGE)).toBeNull();
  });
  it("sits next to its own Inbox nav item", () => {
    render(<SidebarProvider><StudioSidebar inboxBadge={<span data-testid="b">3</span>} /></SidebarProvider>);
    const link = screen.getByRole("link", { name: /Inbox/ });
    expect(link.getAttribute("href")).toBe("/studio/inbox");
    expect(link.getAttribute("aria-current")).toBe("page");
    expect(screen.getByTestId("b").closest("li")).toBe(link.closest("li"));
  });
});
