import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FirstRunStatus, FIRST_RUN_POLL_MS, FIRST_RUN_MAX_POLLS } from "@/components/onboarding/FirstRunStatus";
import { COPY } from "@/components/onboarding/copy";

const running = { status: "running", steps: { seed: { state: "done" } }, startedAt: "2026-11-19T09:00:00.000Z" };
const done = { status: "done", steps: { seed: { state: "done" }, crawl: { state: "skipped", code: "no_site" }, gsc: { state: "skipped", code: "not_connected" } }, startedAt: "2026-11-19T09:00:00.000Z", finishedAt: "2026-11-19T09:01:00.000Z" };
const failed = { status: "failed", steps: { seed: { state: "done" }, crawl: { state: "failed", code: "crawl_error" }, gsc: { state: "skipped", code: "not_connected" } } };

const queue = (...bodies: Array<unknown | number>) => {
  const fn = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => {
    const next = bodies.length > 1 ? bodies.shift() : bodies[0];
    return typeof next === "number" ? Response.json({ error: "x" }, { status: next }) : Response.json(next);
  });
  return fn;
};
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }); };
const tick = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(FIRST_RUN_POLL_MS); }); };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("FirstRunStatus", () => {
  it("reads the status from the gateway, shows running per step, then stops polling once done", async () => {
    const fetchFn = queue(running, running, done);
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    expect(fetchFn.mock.calls[0]![0]).toBe("/api/projects/first-run");
    expect(fetchFn.mock.calls[0]![1]?.method ?? "GET").toBe("GET");
    expect(screen.getByText(COPY.firstRun.running)).toBeTruthy();
    expect(screen.getByText(COPY.firstRun.steps.crawl)).toBeTruthy();
    expect(screen.getAllByText(COPY.firstRun.working).length).toBe(2);
    await tick();
    await tick();
    expect(screen.getByText(COPY.firstRun.done)).toBeTruthy();
    expect(screen.getByText(COPY.firstRun.codes.no_site)).toBeTruthy();
    const calls = fetchFn.mock.calls.length;
    await tick();
    await tick();
    expect(fetchFn.mock.calls.length).toBe(calls);
  });

  it("links to the board route only", async () => {
    render(<FirstRunStatus fetchFn={queue(done) as unknown as typeof fetch} />);
    await flush();
    const link = screen.getByRole("link", { name: COPY.firstRun.board });
    expect(link.getAttribute("href")).toBe("/dashboard");
  });

  it("shows a failed run with the failed step, and stops", async () => {
    const fetchFn = queue(failed);
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    expect(screen.getByText(COPY.firstRun.failed)).toBeTruthy();
    expect(screen.getByText(COPY.firstRun.codes.crawl_error)).toBeTruthy();
    await tick();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("keeps polling while not started, up to a cap, then says so", async () => {
    const fetchFn = queue({ status: "not_started" });
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    expect(screen.getByText(COPY.firstRun.notStarted)).toBeTruthy();
    for (let i = 0; i < FIRST_RUN_MAX_POLLS + 3; i++) await tick();
    expect(fetchFn).toHaveBeenCalledTimes(FIRST_RUN_MAX_POLLS);
    expect(screen.getByText(COPY.firstRun.slow)).toBeTruthy();
  });

  it("an unknown body, an error or a network failure shows the unavailable line, never the body", async () => {
    for (const fetchFn of [
      queue({ status: "done", steps: { seed: { state: "done", message: "<img src=x onerror=alert(1)>" } } }),
      queue(502),
      vi.fn(async () => { throw new Error("offline"); }),
    ]) {
      const { container, unmount } = render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
      await flush();
      expect(screen.getByText(COPY.firstRun.unavailable)).toBeTruthy();
      expect(container.querySelector("img")).toBeNull();
      unmount();
    }
  });

  it("renders nothing when the first run is not available (404)", async () => {
    const fetchFn = queue(404);
    const { container } = render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    expect(container.textContent).toBe("");
    await tick();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("stops polling on unmount", async () => {
    const fetchFn = queue(running);
    const { unmount } = render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    unmount();
    await tick();
    await tick();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
