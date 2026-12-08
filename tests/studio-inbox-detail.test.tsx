import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { InboxPage } from "@/components/studio/InboxPage";
import { INBOX_DETAIL_LABEL } from "@/lib/dashboard/inbox";
import { SAMPLE_INBOX, formatRunCost } from "@/lib/studio";

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({ usePathname: () => "/studio/inbox", useRouter: () => ({ push: vi.fn() }) }));

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const item = { ...SAMPLE_INBOX.items[0]!, detail: { calls: 6, usd: 0.04, weird_key: 7 } };
const live = async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ items: [item] }), { status: 200 })));
  render(<InboxPage live />);
  await screen.findAllByRole("listitem");
};

describe("studio inbox detail labels (UI6-D)", () => {
  it("shows the readable label for a known key", async () => {
    await live();
    expect(screen.getByText(`${INBOX_DETAIL_LABEL.calls}:`)).toBeTruthy();
    expect(screen.queryByText("calls:")).toBeNull();
  });
  it("falls back to the raw key for an unknown key", async () => {
    await live();
    expect(screen.getByText("weird_key:")).toBeTruthy();
  });
  it("formats a cost value with formatRunCost", async () => {
    await live();
    expect(screen.getByText(formatRunCost(0.04))).toBeTruthy();
    expect(screen.queryByText("0.04")).toBeNull();
  });
  it("offers the open quote's two answers and nothing else", async () => {
    await live();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Approve", "Decline"]);
  });
});
