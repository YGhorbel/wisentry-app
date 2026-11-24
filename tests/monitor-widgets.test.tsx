import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CompetitorChangesWidget } from "@/components/dashboard/competitor-changes";
import { DigestCard } from "@/components/dashboard/digest-card";
import { WatchedPages } from "@/components/dashboard/watched-pages";
import { CompetitorsSettings } from "@/components/dashboard/settings-view";
import { getWidget, isWidgetId } from "@/lib/dashboard/widget-registry";
import { SAMPLE_PAGE_WATCHES } from "@/lib/dashboard/gtm-data";
import { sampleMonitorAlerts } from "@/lib/dashboard/monitor-view";
import type { MonitorAlertList } from "@/lib/dashboard/monitor";
import type { PageWatchView, Sourced } from "@/lib/dashboard/source/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

const emptyAlerts: Sourced<MonitorAlertList> = {
  status: "ok", mode: "live", isSample: false, asOf: "2026-11-17T08:00:00.000Z", data: { alerts: [] },
};
const watches = (data: PageWatchView, isSample = true): Sourced<PageWatchView> => ({
  status: "ok", mode: isSample ? "sample" : "live", isSample, asOf: "2026-11-17T08:00:00.000Z", data,
});

describe("DigestCard", () => {
  it("shows the weekly count in a heading, the SAMPLE badge and one line per change", () => {
    render(<DigestCard />);
    expect(screen.getByRole("heading", { name: "This week: 5 changes" })).toBeTruthy();
    expect(screen.getAllByText("SAMPLE").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByText("AI answers mention you less")).toBeTruthy();
  });

  it("shows a quote chip when the evidence has a quote, and says so when there is none", () => {
    render(<DigestCard />);
    expect(screen.getByText(/Sample plan now starts lower/)).toBeTruthy();
    expect(screen.getByText("No quote for this one")).toBeTruthy();
  });

  it("uses the no-evidence card when nothing changed", () => {
    render(<DigestCard value={emptyAlerts} refDay="2026-11-17" />);
    expect(screen.getByText("No changes this week")).toBeTruthy();
    expect(screen.queryByText("SAMPLE")).toBeNull();
    expect(screen.getByText(/Live, updated 17 Nov 2026/)).toBeTruthy();
  });

  it("shows an error state with text, not an empty card", () => {
    render(<DigestCard value={{ status: "error", mode: "live", code: "unavailable" }} />);
    expect(screen.getByText("This list is unavailable right now")).toBeTruthy();
  });

  it("renders no h1 and links to the watch settings", () => {
    render(<DigestCard />);
    expect(screen.queryAllByRole("heading", { level: 1 })).toHaveLength(0);
    expect(screen.getByRole("link", { name: /Manage watches/ }).getAttribute("href")).toBe("/dashboard/settings/competitors");
  });
});

describe("CompetitorChangesWidget (also the page-changes widget)", () => {
  it("lists changes with the competitor name, the watched page and a date", () => {
    render(<CompetitorChangesWidget />);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]).getAllByText(/rival\.example\.com\/pricing/).length).toBeGreaterThan(0);
    expect(within(items[0]).getByText("17 Nov")).toBeTruthy();
    expect(screen.getAllByText("SAMPLE").length).toBeGreaterThan(0);
  });

  it("says the watch cap is unknown instead of a number", () => {
    render(<CompetitorChangesWidget />);
    expect(screen.getByText(/\[PLACEHOLDER: watch cap\]/)).toBeTruthy();
  });

  it("shows an empty message with no changes", () => {
    render(<CompetitorChangesWidget alerts={emptyAlerts} />);
    expect(screen.getByText("No changes yet")).toBeTruthy();
  });

  it("is registered as a board widget, once", () => {
    expect(isWidgetId("competitor-changes")).toBe(true);
    expect(getWidget("competitor-changes").title).toBe("Competitor changes");
    expect(isWidgetId("page-changes")).toBe(false);
  });
});

describe("WatchedPages", () => {
  it("lists each watch with status as icon plus text", () => {
    render(<WatchedPages value={watches(SAMPLE_PAGE_WATCHES)} />);
    expect(screen.getByText("Watching")).toBeTruthy();
    expect(screen.getByText("Needs JavaScript")).toBeTruthy();
    expect(screen.getByText("This page loads with JavaScript. We cannot read it.")).toBeTruthy();
    expect(screen.getByText("rival.example.com/pricing")).toBeTruthy();
    expect(screen.getAllByText("SAMPLE").length).toBeGreaterThan(0);
  });

  it("shows the count against a placeholder cap and no add or remove control", () => {
    render(<WatchedPages value={watches(SAMPLE_PAGE_WATCHES)} />);
    expect(screen.getByText(/2 of \[PLACEHOLDER: watch cap\]/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /add|remove/i })).toBeNull();
  });

  it("opens page links safely", () => {
    render(<WatchedPages value={watches(SAMPLE_PAGE_WATCHES)} />);
    const link = screen.getByRole("link", { name: /rival\.example\.com\/pricing/ });
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("says Not matched yet for an unknown competitor and Not checked yet without a date", () => {
    const data: PageWatchView = {
      watches: [{ id: "pw_1", entityId: "ent_unknown", url: "https://x.example.com/a", status: "fetch_failed" }],
    };
    render(<WatchedPages value={watches(data, false)} />);
    expect(screen.getByText("Not matched yet")).toBeTruthy();
    expect(screen.getByText("Not checked yet")).toBeTruthy();
    expect(screen.getByText("Check failed")).toBeTruthy();
  });

  it("shows the empty state", () => {
    render(<WatchedPages value={{ status: "empty", mode: "live", reason: "no_data" }} />);
    expect(screen.getByText("No data yet")).toBeTruthy();
  });

  it("is shown inside Settings > Competitors", () => {
    render(<CompetitorsSettings />);
    expect(screen.getByRole("heading", { name: "Watched pages" })).toBeTruthy();
  });
});

describe("sample", () => {
  it("monitor sample stays labelled sample", () => {
    const s = sampleMonitorAlerts();
    expect(s.status === "ok" && s.isSample).toBe(true);
  });
});
