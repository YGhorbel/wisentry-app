import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DigestCard } from "@/components/dashboard/digest-card";
import { ListenerMentionsCard } from "@/components/dashboard/listener-mentions-card";
import type { ListenerMention, ListenerMentionsView, MonitorAlertsView, Sourced } from "@/lib/dashboard/source/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

const live = <T,>(data: T, asOf = "2026-11-18T06:10:00.000Z"): Sourced<T> => ({ status: "ok", mode: "live", isSample: false, asOf, data });
const noData = { status: "empty", mode: "live", reason: "no_data" } as const;
const down = { status: "error", mode: "live", code: "unavailable" } as const;

const alerts: Sourced<MonitorAlertsView> = live<MonitorAlertsView>({
  today: "2026-11-19",
  alerts: [
    { id: "mal_1", rule: "visibility_drop", subjectKind: "entity", subjectId: "ent_1", day: "2026-11-18", before: { visibility: 40 }, after: { visibility: 31 }, evidenceIds: [], status: "routed", createdAt: "2026-11-18T06:10:00.000Z" },
    { id: "mal_2", rule: "theme_growing", subjectKind: "theme", subjectId: "mth_1", day: "2026-11-01", before: {}, after: {}, evidenceIds: [], status: "routed", createdAt: "2026-11-01T06:10:00.000Z" },
  ],
});

const mention: ListenerMention = {
  id: "pst_abcdefghijklmnopqrst", source: "linkup:forum", kind: "mention", title: "Anyone tried a fragrance free serum?", url: "https://forum.example/t/123",
  community: "forum.example", postedAt: "2026-11-17T10:00:00.000Z", firstSeenAt: "2026-11-18T06:00:00.000Z", label: "question", intentStrength: "medium",
};

describe("DigestCard with live alerts (A6)", () => {
  it("counts the live week up to the server's day, with a Live badge and no SAMPLE label", () => {
    render(<DigestCard value={alerts} />);
    expect(screen.getByRole("heading", { name: "This week: 1 change" })).toBeTruthy();
    expect(screen.getByText("AI answers mention you less")).toBeTruthy();
    expect(screen.getByText(/visibility 40 to 31/)).toBeTruthy();
    expect(screen.getByText(/Live, updated 18 Nov 2026/)).toBeTruthy();
    expect(screen.queryByText("SAMPLE")).toBeNull();
  });
  it("no live alerts: a 'This week' heading and 'No data yet', never the sample week", () => {
    render(<DigestCard value={noData} />);
    expect(screen.getByRole("heading", { name: "This week" })).toBeTruthy();
    expect(screen.getByText("No data yet")).toBeTruthy();
    expect(screen.queryByText("SAMPLE")).toBeNull();
    expect(screen.queryByText("A topic is growing")).toBeNull();
  });
});

describe("ListenerMentionsCard (A6)", () => {
  it("shows a Linkup result from one Listener run: the title as a safe outside link, where and when", () => {
    render(<ListenerMentionsCard value={live<ListenerMentionsView>({ mentions: [mention] }, mention.firstSeenAt)} />);
    expect(screen.getByRole("heading", { name: "Listener mentions" })).toBeTruthy();
    const link = screen.getByRole("link", { name: mention.title });
    expect(link.getAttribute("href")).toBe(mention.url);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    const item = screen.getByRole("listitem");
    expect(within(item).getByText(/Forum/)).toBeTruthy();
    expect(within(item).getByText(/forum\.example/)).toBeTruthy();
    expect(within(item).getByText(/17 Nov/)).toBeTruthy();
    expect(within(item).getByText(/Question/)).toBeTruthy();
    expect(screen.getByText(/Live, updated 18 Nov 2026/)).toBeTruthy();
    expect(screen.queryByText("SAMPLE")).toBeNull();
  });
  it("no posts yet is 'No data yet'; an outage says so; neither shows a post", () => {
    render(<ListenerMentionsCard value={noData} />);
    expect(screen.getByRole("heading", { name: "Listener mentions" })).toBeTruthy();
    expect(screen.getByText("No data yet")).toBeTruthy();
    expect(screen.queryByRole("listitem")).toBeNull();
    cleanup();
    render(<ListenerMentionsCard value={down} />);
    expect(screen.getByText("This list is unavailable right now")).toBeTruthy();
    expect(screen.queryByRole("listitem")).toBeNull();
  });
  it("renders no h1", () => {
    render(<ListenerMentionsCard value={live<ListenerMentionsView>({ mentions: [mention] })} />);
    expect(screen.queryAllByRole("heading", { level: 1 })).toHaveLength(0);
  });
});
