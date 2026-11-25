import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { InboxPage } from "@/components/studio/InboxPage";
import type { InboxItem } from "@/lib/dashboard/inbox";

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({ usePathname: () => "/studio/inbox", useRouter: () => ({ push: vi.fn() }) }));

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Q3 (#265): ids and enums only. */
const ask = (over: Partial<InboxItem> = {}): InboxItem => ({
  id: `inb_${"2".repeat(20)}`, gate: "capability_request", actions: ["dismiss"], status: "open", runKind: "chat_capability", runId: "chat_run_1",
  detail: { topic_id: "revenue", gap_type: "not_known_yet", widget_group: "none", closest_widget_id: "none", reason: "no_match" },
  createdAt: "2026-11-20T10:00:00.000Z", expiresAt: "2026-11-27T10:00:00.000Z", ...over,
});
const live = async (item: InboxItem) => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ items: [item] }), { status: 200 })));
  render(<InboxPage live />);
  await screen.findAllByRole("listitem");
};

describe("a request to the team in the inbox (Q3, #265)", () => {
  it("never shows an expiry date: requests do not expire", async () => {
    await live(ask());
    expect(screen.queryByText(/expires/i)).toBeNull();
    expect(screen.queryByText("2026-11-27")).toBeNull();
    expect(screen.getByText(/Created/)).toBeTruthy();
  });

  it("shows that the team has seen an open request", async () => {
    await live(ask({ outcome: "seen" }));
    expect(screen.getByText("The team has seen this request")).toBeTruthy();
  });

  it("shows each closing outcome as its fixed line", async () => {
    await live(ask({ status: "cancelled", outcome: "not_planned", decidedBy: "wisentry", decidedAt: "2026-11-22T00:00:00.000Z" }));
    expect(screen.getByText(/Not planned for now/)).toBeTruthy();
    expect(screen.queryByText(/^Cancelled/)).toBeNull();
    cleanup();
    await live(ask({ status: "approved", outcome: "added", decidedBy: "wisentry", decidedAt: "2026-11-22T00:00:00.000Z" }));
    expect(screen.getByText(/Added\. Ask your question again\./)).toBeTruthy();
  });

  it("keeps the expiry line for other gates", async () => {
    await live({ ...ask(), gate: "quote", actions: ["approve", "decline"], runKind: "brief_report", detail: {} });
    expect(screen.getByText(/expires/)).toBeTruthy();
  });
});
