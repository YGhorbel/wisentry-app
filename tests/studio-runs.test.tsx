import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { metadata } from "@/app/studio/runs/page";
import { RunFooter } from "@/components/studio/RunFooter";
import { RunsPage } from "@/components/studio/RunsPage";
import { SidebarProvider } from "@/components/shadcn/sidebar";
import { StudioSidebar } from "@/components/studio/StudioSidebar";
import { PlaygroundView } from "@/components/studio/PlaygroundView";
import { RunRowSchema, SAMPLE_PLAYGROUND, SAMPLE_RUNS, formatRunCost, formatRunSeconds, runFooterLine } from "@/lib/studio";

vi.mock("next/navigation", () => ({ usePathname: () => "/studio/runs", useRouter: () => ({ push: vi.fn() }) }));
beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

describe("run formatting and schema (UI7)", () => {
  it("formats cost and duration", () => {
    expect(formatRunCost(0.04)).toBe("$0.04");
    expect(formatRunCost(0)).toBe("$0.00");
    expect(formatRunSeconds(41_000)).toBe("41 s");
    expect(formatRunSeconds(90_000)).toBe("1 min 30 s");
    expect(runFooterLine({ sources: 6, costUsd: 0.04, durationMs: 41_000 })).toBe("6 sources, $0.04, 41 s");
    expect(runFooterLine({ sources: 1, costUsd: 0, durationMs: 1000 })).toBe("1 source, $0.00, 1 s");
  });
  it("rejects a row with a stray field or a negative cost", () => {
    const row = SAMPLE_RUNS.rows[0]!;
    expect(RunRowSchema.safeParse(row).success).toBe(true);
    expect(RunRowSchema.safeParse({ ...row, apiKey: "x" }).success).toBe(false);
    expect(RunRowSchema.safeParse({ ...row, costUsd: -1 }).success).toBe(false);
  });
});

describe("studio runs page (UI7)", () => {
  it("has one h1, the Sample badge, the placeholder and a spend line", () => {
    render(<RunsPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Runs");
    expect(screen.getAllByText("Sample data").length).toBeGreaterThan(0);
    expect(screen.getByText(/\[PLACEHOLDER: run-list upstream route\]/)).toBeTruthy();
    expect(screen.getByText(/Spend this month/)).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(SAMPLE_RUNS.rows.length);
  });
  it("names failures in words and makes no network call", () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    render(<RunsPage />);
    expect(screen.getByText(/Failed/)).toBeTruthy();
    expect(f).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
  it("expands a run to its timed steps", () => {
    render(<RunsPage />);
    const first = screen.getAllByRole("button", { name: /steps/i })[0]!;
    expect(first.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(first);
    expect(first.getAttribute("aria-expanded")).toBe("true");
    const panel = document.getElementById(first.getAttribute("aria-controls")!)!;
    expect(within(panel).getAllByRole("listitem").length).toBe(SAMPLE_RUNS.rows[0]!.steps.length);
    expect(within(panel).getByText(/Search/)).toBeTruthy();
  });
  it("is noindex", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
  it("is in the sidebar, current on /studio/runs", () => {
    render(
      <SidebarProvider>
        <StudioSidebar />
      </SidebarProvider>,
    );
    const link = screen.getByRole("link", { name: "Runs" });
    expect(link.getAttribute("href")).toBe("/studio/runs");
    expect(link.getAttribute("aria-current")).toBe("page");
  });
});

describe("inline run footer (UI7)", () => {
  const run = SAMPLE_RUNS.rows[1]!;
  it("shows the one-line summary collapsed, then the steps on expand", () => {
    render(<RunFooter run={run} />);
    const btn = screen.getByRole("button", { name: /6 sources, \$0\.04, 41 s/ });
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(/Verify/)).toBeNull();
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/Verify/)).toBeTruthy();
  });
  it("is on agent answers in the sample playground, not on user lines", () => {
    render(<PlaygroundView playground={SAMPLE_PLAYGROUND} />);
    expect(screen.getAllByRole("button", { name: /sources?, \$/ })).toHaveLength(1);
  });
});
