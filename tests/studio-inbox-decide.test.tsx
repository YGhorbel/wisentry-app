import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { InboxPage } from "@/components/studio/InboxPage";
import type { InboxItem } from "@/lib/studio";

/** Queue 6 item 2 (Q16): the Inbox answers its items. One button per offered action, posted to the inbox gateway. */
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({ usePathname: () => "/studio/inbox", useRouter: () => ({ push: vi.fn() }) }));

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const base = { detail: {}, status: "open" as const, runKind: "k", runId: "r", createdAt: "2026-11-17T07:00:00.000Z", expiresAt: "2026-11-24T07:00:00.000Z" };
const QUOTE: InboxItem = { ...base, id: "inb_quote00000000000000a", gate: "quote", actions: ["approve", "decline"] };
const CAP: InboxItem = { ...base, id: "inb_cap00000000000000000", gate: "monthly_cap", actions: ["raise_limit", "wait"] };
const BRIEF: InboxItem = { ...base, id: "inb_brief00000000000000a", gate: "brief_change", actions: ["approve", "decline"] };
const ALERT: InboxItem = { ...base, id: "inb_alert00000000000000a", gate: "alert", actions: ["acknowledge", "dismiss"] };
const DONE: InboxItem = { ...QUOTE, id: "inb_done000000000000000a", status: "declined", decidedAt: "2026-11-17T08:00:00.000Z" };

type Reply = { status: number; body: unknown } | Promise<{ status: number; body: unknown }>;
/** Fake gateway: GET /api/studio/inbox lists `items`; POST /api/inbox/:id/decide answers with `decide()`. */
function gateway(items: InboxItem[], decide: () => Reply = () => ({ status: 200, body: { status: "approved" } })) {
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    const r = url === "/api/studio/inbox" ? { status: 200, body: { items } } : init?.method === "POST" ? await decide() : { status: 404, body: {} };
    return new Response(JSON.stringify(r.body), { status: r.status });
  });
  vi.stubGlobal("fetch", f);
  return f;
}
const row = async (gateLabel: string) => (await screen.findByText(gateLabel)).closest("li") as HTMLElement;
const posts = (f: ReturnType<typeof gateway>) => f.mock.calls.filter(([, init]) => init?.method === "POST");

describe("studio inbox approve and decline", () => {
  it("offers one button per action, with the gate's own wording", async () => {
    gateway([QUOTE, CAP, BRIEF, ALERT]);
    render(<InboxPage live />);
    const q = within(await row("Approve the cost of this run"));
    expect(q.getByRole("button", { name: "Approve" })).toBeTruthy();
    expect(q.getByRole("button", { name: "Decline" })).toBeTruthy();
    const c = within(await row("Monthly limit reached"));
    expect(c.getByRole("button", { name: "Raise the limit" })).toBeTruthy();
    expect(c.getByRole("button", { name: "Wait until next month" })).toBeTruthy();
    const b = within(await row("Review a change to your Brief"));
    expect(b.getAllByRole("button").map((x) => x.textContent)).toEqual(["Approve", "Decline"]);
    const a = within(await row("Something moved"));
    expect(a.getAllByRole("button").map((x) => x.textContent)).toEqual(["Got it", "Dismiss"]);
  });
  it("approve posts the action to the inbox gateway and shows the decision", async () => {
    const f = gateway([QUOTE]);
    render(<InboxPage live />);
    fireEvent.click(within(await row("Approve the cost of this run")).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(screen.getByText("Approved")).toBeTruthy());
    const [url, init] = posts(f)[0]!;
    expect(url).toBe(`/api/inbox/${QUOTE.id}/decide`);
    expect(JSON.parse(String(init?.body))).toEqual({ action: "approve" });
    expect(screen.queryAllByRole("button", { name: /approve|decline/i })).toHaveLength(0);
  });
  it("decline records the answer and removes the buttons", async () => {
    const f = gateway([QUOTE], () => ({ status: 200, body: { status: "declined" } }));
    render(<InboxPage live />);
    fireEvent.click(within(await row("Approve the cost of this run")).getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(screen.getByText("Declined")).toBeTruthy());
    expect(JSON.parse(String(posts(f)[0]![1]?.body))).toEqual({ action: "decline" });
    expect(screen.queryAllByRole("button", { name: /approve|decline/i })).toHaveLength(0);
  });
  it("disables the row's buttons while the answer is being saved", async () => {
    let release: (r: { status: number; body: unknown }) => void = () => {};
    gateway([QUOTE], () => new Promise((r) => { release = r; }));
    render(<InboxPage live />);
    const r = within(await row("Approve the cost of this run"));
    fireEvent.click(r.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect((r.getByRole("button", { name: "Decline" }) as HTMLButtonElement).disabled).toBe(true));
    release({ status: 200, body: { status: "approved" } });
    await waitFor(() => expect(screen.getByText("Approved")).toBeTruthy());
  });
  it("a failed save keeps the item waiting and says so, without the upstream text", async () => {
    gateway([QUOTE], () => ({ status: 502, body: { error: "upstream secret" } }));
    render(<InboxPage live />);
    const r = within(await row("Approve the cost of this run"));
    fireEvent.click(r.getByRole("button", { name: "Approve" }));
    expect((await r.findByRole("alert")).textContent).toBe("Your answer was not saved. Try again.");
    expect(r.getByText("Waiting")).toBeTruthy();
    expect((r.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(/upstream secret/)).toBeNull();
  });
  it("an item answered elsewhere says so and reloads the list", async () => {
    const f = gateway([QUOTE], () => ({ status: 409, body: { error: "Already decided" } }));
    render(<InboxPage live />);
    fireEvent.click(within(await row("Approve the cost of this run")).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(f.mock.calls.filter(([u]) => u === "/api/studio/inbox")).toHaveLength(2));
  });
  it("a decided item has no buttons and shows when it was decided", async () => {
    gateway([DONE]);
    render(<InboxPage live />);
    const r = within(await row("Approve the cost of this run"));
    expect(r.queryAllByRole("button")).toHaveLength(0);
    expect(r.getByText("2026-11-17", { selector: "time[datetime='2026-11-17T08:00:00.000Z']" })).toBeTruthy();
  });
  it("sample rows offer no buttons, so nothing is posted", async () => {
    const f = gateway([]);
    render(<InboxPage live={false} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(f).not.toHaveBeenCalled();
  });
});
