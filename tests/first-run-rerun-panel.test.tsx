// A3 re-run: a failed first run (or one that went stale) stops polling and offers a "Run it again" button (label approved in #205),
// which posts {retry: true}. Fakes only: fetch is a stub, no network.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FirstRunStatus, FIRST_RUN_POLL_MS } from "@/components/onboarding/FirstRunStatus";
import { COPY } from "@/components/onboarding/copy";

const failed = { status: "failed", steps: { seed: { state: "done" }, crawl: { state: "failed", code: "crawl_error" }, gsc: { state: "skipped", code: "not_connected" } }, startedAt: "2026-11-19T09:00:00.000Z", finishedAt: "2026-11-19T09:01:00.000Z", packRef: "b2b@1" };
const stale = { status: "failed", code: "stale", steps: {}, startedAt: "2026-11-19T09:00:00.000Z", packRef: "b2b@1" };
const started = { status: "running", steps: {}, startedAt: "2026-11-19T10:00:00.000Z", packRef: "b2b@1" };
const done = { status: "done", steps: { seed: { state: "done" }, crawl: { state: "done" }, gsc: { state: "skipped", code: "not_connected" } }, startedAt: "2026-11-19T10:00:00.000Z", finishedAt: "2026-11-19T10:01:00.000Z", packRef: "b2b@1" };

const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }); };
const tick = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(FIRST_RUN_POLL_MS); }); };
const routes = (gets: unknown[], post: () => Response | Promise<Response>) => vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url, init) => {
  if (url === "/api/projects/first-run/class" && init?.method === "POST") return post();
  const next = gets.length > 1 ? gets.shift() : gets[0];
  return Response.json(next);
});
const press = async (label: string) => { await act(async () => { screen.getByRole("button", { name: label }).click(); }); await flush(); };
const posts = (fn: ReturnType<typeof routes>) => fn.mock.calls.filter(([u, i]) => u === "/api/projects/first-run/class" && i?.method === "POST");
const gets = (fn: ReturnType<typeof routes>) => fn.mock.calls.filter(([u]) => u === "/api/projects/first-run");

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("FirstRunStatus: a failed or stale run can be started again", () => {
  it("a failed run keeps its line, steps and board link, shows the retry button, and stops polling", async () => {
    const fetchFn = routes([failed], () => Response.json({}));
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    expect(screen.getByText(COPY.firstRun.failed)).toBeTruthy();
    expect(screen.getByText(COPY.firstRun.codes.crawl_error)).toBeTruthy();
    expect(screen.getByRole("link", { name: COPY.firstRun.board }).getAttribute("href")).toBe("/dashboard");
    expect(screen.getByRole("button", { name: COPY.firstRun.runAgain })).toBeTruthy();
    await tick();
    await tick();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("a stale run reads failed and shows the same retry button", async () => {
    render(<FirstRunStatus fetchFn={routes([stale], () => Response.json({})) as unknown as typeof fetch} />);
    await flush();
    expect(screen.getByText(COPY.firstRun.failed)).toBeTruthy();
    expect(screen.getByRole("button", { name: COPY.firstRun.runAgain })).toBeTruthy();
  });

  it("the retry posts {retry: true} with no class, shows the started run, polls again until done, and the button goes", async () => {
    const fetchFn = routes([failed, started, done], () => Response.json({ outcome: "started", view: started }));
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    await press(COPY.firstRun.runAgain);
    const [post] = posts(fetchFn);
    expect(JSON.parse(String(post![1]!.body))).toEqual({ retry: true });
    expect(screen.getByText(COPY.firstRun.running)).toBeTruthy();
    expect(screen.queryByRole("button", { name: COPY.firstRun.runAgain })).toBeNull();
    await tick();
    await tick();
    expect(screen.getByText(COPY.firstRun.done)).toBeTruthy();
    expect(screen.queryByRole("button", { name: COPY.firstRun.runAgain })).toBeNull();
  });

  it("a retry answered already with a run still failed keeps the button, shows the retry line and does not poll", async () => {
    const fetchFn = routes([failed], () => Response.json({ outcome: "already", view: failed }));
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    await press(COPY.firstRun.runAgain);
    expect(screen.getByText(COPY.firstRun.classRetry)).toBeTruthy();
    expect((screen.getByRole("button", { name: COPY.firstRun.runAgain }) as HTMLButtonElement).disabled).toBe(false);
    const n = gets(fetchFn).length;
    await tick();
    expect(gets(fetchFn).length).toBe(n);
  });

  it("a refusal shows its fixed line, and an error or an unknown body shows the retry line, never the body", async () => {
    for (const [post, line] of [
      [() => Response.json({ error: "busy" }, { status: 409 }), COPY.firstRun.classRefusals.busy],
      [() => Response.json({ error: "x" }, { status: 502 }), COPY.firstRun.classRetry],
      [() => Response.json({ outcome: "started", view: { status: "done", steps: { seed: { state: "done", message: "<img src=x>" } } } }), COPY.firstRun.classRetry],
    ] as const) {
      const { container, unmount } = render(<FirstRunStatus fetchFn={routes([failed], post) as unknown as typeof fetch} />);
      await flush();
      await press(COPY.firstRun.runAgain);
      expect(screen.getByText(line)).toBeTruthy();
      expect(container.querySelector("img")).toBeNull();
      expect(screen.getByRole("button", { name: COPY.firstRun.runAgain })).toBeTruthy();
      unmount();
    }
  });

  it("a retry refused for consent switches to the way to the terms", async () => {
    render(<FirstRunStatus fetchFn={routes([failed], () => Response.json({ error: "not_allowed" }, { status: 409 })) as unknown as typeof fetch} />);
    await flush();
    await press(COPY.firstRun.runAgain);
    expect(screen.getByText(COPY.firstRun.consentRequired)).toBeTruthy();
    expect(screen.queryByRole("button", { name: COPY.firstRun.runAgain })).toBeNull();
  });

  it("the button is disabled while the retry is saving, so one press sends one POST", async () => {
    let release: (r: Response) => void = () => {};
    const fetchFn = routes([failed], () => new Promise<Response>((r) => { release = r; }));
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    await press(COPY.firstRun.runAgain);
    expect((screen.getByRole("button", { name: COPY.firstRun.runAgain }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { screen.getByRole("button", { name: COPY.firstRun.runAgain }).click(); });
    expect(posts(fetchFn).length).toBe(1);
    await act(async () => { release(Response.json({ outcome: "already", view: failed })); });
    await flush();
  });

  it("the failed-run button says the approved label, Run it again (#205); class_set keeps its own start label", () => {
    expect(COPY.firstRun.runAgain).toBe("Run it again");
    expect(COPY.firstRun.retryRun).toBe("Start my first run");
  });

  it("a failed run shows Run it again, not the class_set start label", async () => {
    render(<FirstRunStatus fetchFn={routes([failed], () => Response.json({})) as unknown as typeof fetch} />);
    await flush();
    expect(screen.getByRole("button", { name: "Run it again" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: COPY.firstRun.retryRun })).toBeNull();
  });

  it("no enabled Run it again while the new run is in progress; it comes back, enabled, once that run fails", async () => {
    let release: (r: Response) => void = () => {};
    const fetchFn = routes([failed, started, failed], () => new Promise<Response>((r) => { release = r; }));
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    await press(COPY.firstRun.runAgain);
    const button = screen.getByRole("button", { name: COPY.firstRun.runAgain }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    await act(async () => { release(Response.json({ outcome: "started", view: started })); });
    await flush();
    expect(screen.getByText(COPY.firstRun.running)).toBeTruthy();
    expect(screen.queryByRole("button", { name: COPY.firstRun.runAgain })).toBeNull();
    await tick();
    await tick();
    expect(screen.getByText(COPY.firstRun.failed)).toBeTruthy();
    const again = screen.getByRole("button", { name: COPY.firstRun.runAgain }) as HTMLButtonElement;
    expect(again.disabled).toBe(false);
    expect(again.getAttribute("aria-busy")).toBeNull();
    expect(posts(fetchFn).length).toBe(1);
  });

  it("a done run shows no retry button", async () => {
    render(<FirstRunStatus fetchFn={routes([done], () => Response.json({})) as unknown as typeof fetch} />);
    await flush();
    expect(screen.queryByRole("button", { name: COPY.firstRun.runAgain })).toBeNull();
  });
});
