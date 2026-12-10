import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SourcedState } from "@/components/dashboard/sourced-state";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import DashboardError from "@/app/dashboard/error";
import DashboardLoading from "@/app/dashboard/loading";
import type { Sourced } from "@/lib/dashboard/source/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

const ok = (isSample: boolean, asOf = "2026-11-10"): Sourced<string[]> => ({
  status: "ok",
  mode: isSample ? "sample" : "live",
  isSample,
  asOf,
  data: ["a", "b"],
});
const list = (items: string[]) => (
  <ul>
    {items.map((i) => (
      <li key={i}>{i}</li>
    ))}
  </ul>
);

describe("SourcedState", () => {
  it("shows a visible SAMPLE badge with sample data", () => {
    render(<SourcedState value={ok(true)}>{list}</SourcedState>);
    expect(screen.getByText("SAMPLE")).toBeTruthy();
    expect(screen.getByText("a")).toBeTruthy();
    expect(screen.queryByText(/Live/)).toBeNull();
  });

  it("shows 'Live, updated <date>' with live data", () => {
    render(<SourcedState value={ok(false)}>{list}</SourcedState>);
    expect(screen.getByText("Live, updated 10 Nov 2026")).toBeTruthy();
    expect(screen.queryByText("SAMPLE")).toBeNull();
  });

  it("shows plain Live when asOf is not a date", () => {
    render(<SourcedState value={ok(false, "never")}>{list}</SourcedState>);
    expect(screen.getByText("Live")).toBeTruthy();
  });

  it("shows a skeleton, role=status and aria-busy while loading", () => {
    const { container } = render(<SourcedState value={undefined}>{list}</SourcedState>);
    expect(screen.getByRole("status")).toBeTruthy();
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(screen.queryByText("a")).toBeNull();
  });

  it.each([
    ["no_brand", /brand/i],
    ["no_runs", /run/i],
    ["no_data", /no data/i],
  ] as const)("renders an empty message and one action for %s", (reason, text) => {
    render(<SourcedState value={{ status: "empty", mode: "live", reason }}>{list}</SourcedState>);
    expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    expect(screen.queryAllByRole("link").length + screen.queryAllByRole("button").length).toBe(1);
  });

  it("no_brand action links to brand settings", () => {
    render(<SourcedState value={{ status: "empty", mode: "live", reason: "no_brand" }}>{list}</SourcedState>);
    expect(screen.getByRole("link").getAttribute("href")).toBe("/dashboard/settings/brand");
  });

  it("offers Try again for unavailable and bad_data", () => {
    const onRetry = vi.fn();
    for (const code of ["unavailable", "bad_data"] as const) {
      const { unmount } = render(
        <SourcedState value={{ status: "error", mode: "live", code }} onRetry={onRetry}>
          {list}
        </SourcedState>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      unmount();
    }
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it("rate_limited says try again in a minute and has no retry button", () => {
    render(<SourcedState value={{ status: "error", mode: "live", code: "rate_limited" }}>{list}</SourcedState>);
    expect(screen.getByText(/Try again in a minute/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("never uses red and adds no heading level one", () => {
    const { container } = render(
      <SourcedState value={{ status: "error", mode: "live", code: "unavailable" }}>{list}</SourcedState>,
    );
    // The shared Button carries aria-invalid:destructive utilities; check everything else.
    const clone = container.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("button").forEach((b) => b.remove());
    expect(clone.innerHTML).not.toMatch(/red|destructive/i);
    // The buttons themselves: only the shadcn aria-invalid: variants may mention destructive.
    const buttons = container.querySelectorAll("button");
    expect(buttons.length).toBeGreaterThan(0);
    buttons.forEach((b) => {
      const tokens = b.className.split(/\s+/).filter((t) => t && !t.split(":").includes("aria-invalid"));
      expect(tokens.filter((t) => /red|destructive/i.test(t))).toEqual([]);
    });
    expect(container.querySelector("h1")).toBeNull();
  });
});

describe("StateSkeleton", () => {
  it("pulses only when motion is allowed", () => {
    const { container } = render(<StateSkeleton />);
    const bars = container.querySelectorAll('[data-slot="skeleton"]');
    expect(bars.length).toBeGreaterThan(0);
    bars.forEach((b) => {
      expect(b.className).toContain("motion-reduce:animate-none");
    });
  });
});

describe("dashboard error.tsx and loading.tsx", () => {
  it("error boundary shows an icon, hides the message, calls retry, has one h1", () => {
    const retry = vi.fn();
    const { container } = render(<DashboardError error={new Error("boom secret@x.com")} retry={retry} />);
    expect(screen.queryByText(/secret@x\.com/)).toBeNull();
    expect(container.querySelector("svg")).toBeTruthy();
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("loading shows a busy status skeleton", () => {
    const { container } = render(<DashboardLoading />);
    expect(screen.getByRole("status")).toBeTruthy();
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
  });
});
