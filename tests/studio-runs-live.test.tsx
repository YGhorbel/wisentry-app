import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunFooter } from "@/components/studio/RunFooter";
import { runsLive } from "@/components/studio/RunsLoader";
import { RunsPage } from "@/components/studio/RunsPage";
import type { RunRow } from "@/lib/studio";

const ID = "3f1c2a90-7b1e-4c55-9d1a-0c2b8e5f6a71";
const row = (o: Partial<RunRow> = {}): RunRow => ({
  id: ID, startedAt: "2026-11-18T06:00:00.000Z", what: "listener-workflow · schedule", sources: 31, costUsd: 0.41, durationMs: 128_000, status: "ok", steps: [], ...o,
});
const list = { rows: [row(), row({ id: "r2", what: "brief-workflow · founder", status: "waiting", durationMs: null }), row({ id: "r3", what: "monitor-workflow · dev", status: "stopped", failure: "restart_abandoned" })], spendUsd: 1.5, capUsd: 20 };
const detail = { run: row({ steps: [{ name: "search", ms: 22_000 }, { name: "fetch", ms: null, errorCode: "FetchTimeout" }] }) };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function stub(handler: (url: string) => Response) {
  const f = vi.fn(async (u: RequestInfo | URL) => handler(String(u)));
  vi.stubGlobal("fetch", f);
  return f;
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("runs page, live in the dev Studio (H5)", () => {
  it("reads the gateway and never shows the sample badge or placeholder", async () => {
    const f = stub(() => reply(list));
    render(<RunsPage live />);
    expect(await screen.findByText("listener-workflow · schedule")).toBeTruthy();
    expect(f.mock.calls[0]![0]).toBe("/api/studio/runs");
    expect(screen.queryByText("Sample data")).toBeNull();
    expect(screen.queryByText(/PLACEHOLDER/)).toBeNull();
    expect(screen.queryByText(/\[SAMPLE\]/)).toBeNull();
    expect(screen.getByText(/Spend this month/).textContent).toContain("$1.50");
    expect(screen.getByText(/Spend this month/).textContent).toContain("$20.00");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
  it("names each status in words, with the reason id", async () => {
    stub(() => reply(list));
    render(<RunsPage live />);
    expect(await screen.findByText("OK")).toBeTruthy();
    expect(screen.getByText("Waiting")).toBeTruthy();
    expect(screen.getByText("Stopped (restart_abandoned)")).toBeTruthy();
    expect(screen.getByText(/in progress/)).toBeTruthy();
  });
  it("loads a run's steps on expand, with name, latency and error code", async () => {
    const f = stub((u) => reply(u.endsWith(ID) ? detail : list));
    render(<RunsPage live />);
    await screen.findByText("listener-workflow · schedule");
    const btn = screen.getAllByRole("button", { name: /steps/i })[0]!;
    fireEvent.click(btn);
    const panelOf = () => document.getElementById(btn.getAttribute("aria-controls")!)!;
    await waitFor(() => expect(within(panelOf()).getAllByRole("listitem")).toHaveLength(2));
    const panel = panelOf();
    expect(within(panel).getByText(/search/).textContent).toBeTruthy();
    expect(within(panel).getByText("22 s")).toBeTruthy();
    expect(within(panel).getByText(/FetchTimeout/)).toBeTruthy();
    expect(f.mock.calls.map((c) => String(c[0]))).toContain(`/api/studio/runs/${ID}`);
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(f.mock.calls.filter((c) => String(c[0]).endsWith(ID))).toHaveLength(1);
  });
  it("says so when a run has no steps or its steps fail to load", async () => {
    stub((u) => (u.endsWith(ID) ? reply({ error: "x" }, 503) : reply(list)));
    render(<RunsPage live />);
    await screen.findByText("listener-workflow · schedule");
    fireEvent.click(screen.getAllByRole("button", { name: /steps/i })[0]!);
    expect(await screen.findByText("Steps could not load. Try again.")).toBeTruthy();
  });
  it("shows a fixed sentence and a retry on 503 or 429, never the sample", async () => {
    stub(() => reply({ error: "LINKUP_API_KEY /home/x" }, 503));
    render(<RunsPage live />);
    expect(await screen.findByText("Runs are not available right now. Try again.")).toBeTruthy();
    expect(screen.queryByText("Sample data")).toBeNull();
    expect(screen.queryByText(/LINKUP|home/)).toBeNull();
    cleanup();
    let n = 0;
    stub(() => (n++ === 0 ? reply({}, 429) : reply(list)));
    render(<RunsPage live />);
    expect(await screen.findByText("Too many requests. Wait a moment.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("listener-workflow · schedule")).toBeTruthy();
  });
  it("refuses a body that fails the RunRow schema", async () => {
    stub(() => reply({ ...list, rows: [{ ...row(), email: "founder@example.com" }] }));
    render(<RunsPage live />);
    expect(await screen.findByText("Runs are not available right now. Try again.")).toBeTruthy();
    expect(screen.queryByText(/founder/)).toBeNull();
  });
  it("has an empty state", async () => {
    stub(() => reply({ rows: [], spendUsd: 0, capUsd: 20 }));
    render(<RunsPage live />);
    expect(await screen.findByText("No runs yet for this project.")).toBeTruthy();
  });
});

describe("runs page, sample and pending (H5)", () => {
  it("is labelled sample by default and makes no network call", () => {
    const f = stub(() => reply(list));
    render(<RunsPage />);
    expect(screen.getAllByText("Sample data").length).toBeGreaterThan(0);
    cleanup();
    render(<RunsPage live={false} />);
    expect(screen.getAllByText("Sample data").length).toBeGreaterThan(0);
    expect(f).not.toHaveBeenCalled();
  });
  it("while deciding shows the heading only: no sample badge, no rows, no call", () => {
    const f = stub(() => reply(list));
    render(<RunsPage pending />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Runs");
    expect(screen.queryByText("Sample data")).toBeNull();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(f).not.toHaveBeenCalled();
  });
  it("is live only in development with the agents server configured", () => {
    const cfg = { AGENTS_URL: "http://agents", MASTRA_INTERNAL_TOKEN: "t".repeat(32) };
    expect(runsLive({ DEPLOY_ENV: "development", ...cfg })).toBe(true);
    expect(runsLive({ DEPLOY_ENV: "development" })).toBe(false);
    expect(runsLive({ DEPLOY_ENV: "production", ...cfg })).toBe(false);
    expect(runsLive({ ...cfg })).toBe(false);
    expect(runsLive({ DEPLOY_ENV: "development", AUTH_SESSION_SECRET: "s".repeat(40), AUTH_SITE_URL: "http://localhost:3000", ...cfg })).toBe(true);
    expect(runsLive({ DEPLOY_ENV: "development", AUTH_SESSION_SECRET: "short", ...cfg })).toBe(false);
  });
});

describe("run footer, live (H5)", () => {
  it("loads the steps on expand when live", async () => {
    const f = stub(() => reply(detail));
    render(<RunFooter run={row()} live />);
    const btn = screen.getByRole("button", { name: /31 sources, \$0\.41, 2 min 8 s/ });
    expect(f).not.toHaveBeenCalled();
    fireEvent.click(btn);
    expect(await screen.findByText(/FetchTimeout/)).toBeTruthy();
    expect(f.mock.calls[0]![0]).toBe(`/api/studio/runs/${ID}`);
  });
  it("never calls the gateway when not live", () => {
    const f = stub(() => reply(detail));
    render(<RunFooter run={row({ steps: [{ name: "Search", ms: 1000 }] })} />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByText(/Search/)).toBeTruthy();
    expect(f).not.toHaveBeenCalled();
  });
});
