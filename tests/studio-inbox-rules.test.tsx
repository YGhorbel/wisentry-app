import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { InboxPage } from "@/components/studio/InboxPage";
import type { InboxItem } from "@/lib/studio";

/** #177 item 4: the Inbox page follows the approval rules. Fake gateway only. */
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({ usePathname: () => "/studio/inbox", useRouter: () => ({ push: vi.fn() }) }));

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const base = { detail: {}, status: "open" as const, runKind: "insight_explore", runId: "r", createdAt: "2026-11-17T07:00:00.000Z", expiresAt: "2026-11-24T07:00:00.000Z" };
const QUOTE: InboxItem = { ...base, id: "inb_quote00000000000000a", gate: "quote", actions: ["approve", "decline"], detail: { mode: "explore", costUsd: 0.04 }, cost: { estimateUsd: 0.04, dayLeftUsd: 0.75 } };
const alert = (n: number): InboxItem => ({ ...base, id: `inb_alert00000000000000${n}`, gate: "alert", runKind: "monitor_alert", detail: { rule: "price_drop" }, actions: ["acknowledge", "dismiss"] });
const APPROVED: InboxItem = { ...QUOTE, id: "inb_done000000000000000a", status: "approved", decidedAt: "2026-11-17T08:00:00.000Z", decidedBy: "you", cost: undefined };
const DECLINED: InboxItem = { ...alert(9), status: "declined", decidedAt: "2026-11-16T08:00:00.000Z", decidedBy: "someone_else" };

function gateway(items: InboxItem[], decide = () => ({ status: 200, body: { status: "approved" } })) {
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    const r = url === "/api/studio/inbox" ? { status: 200, body: { items } } : init?.method === "POST" ? decide() : { status: 404, body: {} };
    return new Response(JSON.stringify(r.body), { status: r.status });
  });
  vi.stubGlobal("fetch", f);
  return f;
}
const posts = (f: ReturnType<typeof gateway>) => f.mock.calls.filter(([, init]) => init?.method === "POST");
const section = async (name: string) => (await screen.findByRole("heading", { level: 2, name })).closest("section") as HTMLElement;

describe("each card names the exact action it will run", () => {
  it("an open quote says what each button starts or stops", async () => {
    gateway([QUOTE]);
    render(<InboxPage live />);
    expect(await screen.findByText("Approve: Start the Explore insights run (one run, for this project only).")).toBeTruthy();
    expect(screen.getByText("Decline: Stop the Explore insights run (nothing is spent).")).toBeTruthy();
  });
  it("a decided card says what ran", async () => {
    gateway([APPROVED]);
    render(<InboxPage live />);
    expect(await screen.findByText("What ran: Start the Explore insights run (one run, for this project only).")).toBeTruthy();
  });
});

describe("no approve-all", () => {
  it("has no bulk control, and answering one batched item posts that one id only", async () => {
    const f = gateway([alert(1), alert(2), alert(3), QUOTE]);
    render(<InboxPage live />);
    await screen.findByText("3 waiting: Something moved");
    expect(screen.queryAllByRole("button", { name: /\ball\b/i })).toHaveLength(0);
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    const cards = within(await section("Waiting")).getAllByText("Something moved").map((x) => x.closest("li") as HTMLElement);
    fireEvent.click(within(cards[1]!).getByRole("button", { name: "Got it" }));
    await waitFor(() => expect(posts(f)).toHaveLength(1));
    expect(posts(f)[0]![0]).toBe(`/api/inbox/${alert(2).id}/decide`);
    await waitFor(() => expect(within(cards[0]!).getByText("Waiting")).toBeTruthy());
    expect(within(cards[2]!).getByRole("button", { name: "Got it" })).toBeTruthy();
  });
});

describe("past decisions are kept", () => {
  it("decided cards sit in a Decided list, newest first, with who, when and the outcome", async () => {
    gateway([QUOTE, DECLINED, APPROVED]);
    render(<InboxPage live />);
    const decided = within(await section("Decided"));
    const rows = decided.getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText(/^Approved by you on/)).toBeTruthy();
    expect(rows[0]!.querySelector(`time[datetime='${APPROVED.decidedAt}']`)?.textContent).toBe("2026-11-17");
    expect(within(rows[1]!).getByText(/^Declined by someone else on this project on/)).toBeTruthy();
    expect(decided.queryAllByRole("button")).toHaveLength(0);
    expect(within(await section("Waiting")).getAllByRole("listitem")).toHaveLength(1);
  });
  it("an answer moves the card to Decided, still readable, as decided by you", async () => {
    gateway([QUOTE]);
    render(<InboxPage live />);
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    const decided = within(await section("Decided"));
    expect(await decided.findByText(/^Approved by you on/)).toBeTruthy();
    expect(decided.getByText("Approve the cost of this run")).toBeTruthy();
  });
});

describe("updates are batched", () => {
  it("several open items of the same kind show as one summary line that opens the cards", async () => {
    gateway([alert(1), alert(2), alert(3), QUOTE]);
    render(<InboxPage live />);
    const summary = await screen.findByText("3 waiting: Something moved");
    const details = summary.closest("details") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    fireEvent.click(summary);
    expect(within(details).getAllByRole("button", { name: "Got it" })).toHaveLength(3);
    expect(screen.queryByText(/waiting: Approve the cost/)).toBeNull();
  });
});

describe("cost is shown when spend applies", () => {
  it("an open quote shows its estimate and today's room", async () => {
    gateway([QUOTE]);
    render(<InboxPage live />);
    expect(await screen.findByText("$0.04")).toBeTruthy();
    expect(screen.getByText("Left today:")).toBeTruthy();
    expect(screen.getByText("$0.75")).toBeTruthy();
    expect(screen.queryByText("costUsd:")).toBeNull();
  });
  it("with no estimate it says Cost not known, never $0", async () => {
    gateway([{ ...QUOTE, detail: { mode: "explore" }, cost: { estimateUsd: null, dayLeftUsd: null } }]);
    render(<InboxPage live />);
    expect(await screen.findByText("Cost not known")).toBeTruthy();
    expect(screen.getByText("Not known")).toBeTruthy();
    expect(screen.queryByText(/\$0\.00/)).toBeNull();
  });
  it("items where spend does not apply show no cost line", async () => {
    gateway([alert(1)]);
    render(<InboxPage live />);
    await screen.findByText("Something moved");
    expect(screen.queryByText("Estimated cost:")).toBeNull();
  });
});
