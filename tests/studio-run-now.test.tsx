import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunsPage } from "@/components/studio/RunsPage";

const list = { rows: [], spendUsd: 0, capUsd: 5 };
const fp = "a".repeat(64);
const quote = { usd: 0, jobs: 3, targets: ["stub"], maxUsdRun: 1, runType: "dev", skipped: {}, fingerprint: fp };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
type Init = { method?: string } | undefined;
/** Fake gateways: the runs list answers `list`; the run gateway answers `run(url)`. */
function stub(run: (url: string) => Response) {
  const f = vi.fn(async (u: RequestInfo | URL, init?: Init) => {
    const url = String(u);
    if (url.startsWith("/api/visibility/run")) return run(url);
    void init;
    return reply(list);
  });
  vi.stubGlobal("fetch", f);
  return f;
}
const runCalls = (f: ReturnType<typeof stub>) => f.mock.calls.map((c) => [String(c[0]), (c[1] as Init)?.method]).filter(([u]) => u!.startsWith("/api/visibility/run"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Run now on the runs page (A7)", () => {
  it("is not on the sample page", () => {
    const f = stub(() => reply({ started: false, quote }));
    render(<RunsPage />);
    expect(screen.queryByRole("button", { name: "Run now" })).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("shows the quote first and starts nothing until confirmed", async () => {
    const f = stub(() => reply({ started: false, quote }));
    render(<RunsPage live />);
    fireEvent.click(await screen.findByRole("button", { name: "Run now" }));
    const line = await screen.findByText(/Worst-case cost/);
    expect(line.textContent).toContain("3 questions");
    expect(line.textContent).toContain("stub");
    expect(line.textContent).toContain("$0.00");
    expect(line.textContent).toContain("$1.00");
    expect(screen.getByRole("button", { name: "Confirm run" })).toBeTruthy();
    expect(runCalls(f)).toEqual([["/api/visibility/run", "POST"]]);
  });

  it("starts the run on confirm and reloads the list", async () => {
    const f = stub((u) => (u.includes("?confirm=1") ? reply({ started: true, quote }, 202) : reply({ started: false, quote })));
    render(<RunsPage live />);
    fireEvent.click(await screen.findByRole("button", { name: "Run now" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm run" }));
    expect((await screen.findByText(/Run started/)).closest("[role=status]")).toBeTruthy();
    expect(runCalls(f)).toEqual([["/api/visibility/run", "POST"], [`/api/visibility/run?confirm=1&quote=${fp}`, "POST"]]);
    expect(f.mock.calls.filter((c) => String(c[0]) === "/api/studio/runs").length).toBeGreaterThanOrEqual(2);
  });

  it("names the monthly cap and offers no confirm", async () => {
    stub(() => reply({ error: "monthly_cap", quote }, 409));
    render(<RunsPage live />);
    fireEvent.click(await screen.findByRole("button", { name: "Run now" }));
    expect((await screen.findByText(/monthly spend cap/)).closest("[role=status]")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirm run" })).toBeNull();
  });

  it("says the quote changed, offers no confirm, and starts nothing when the plan moved after the quote", async () => {
    stub((u) => (u.includes("?confirm=1") ? reply({ error: "quote_changed", quote }, 409) : reply({ started: false, quote })));
    render(<RunsPage live />);
    fireEvent.click(await screen.findByRole("button", { name: "Run now" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm run" }));
    expect((await screen.findByText(/quote changed/)).closest("[role=status]")).toBeTruthy();
    expect(screen.queryByText(/Run started/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Confirm run" })).toBeNull();
  });

  it("cancels back to the Run now button with no further call", async () => {
    const f = stub(() => reply({ started: false, quote }));
    render(<RunsPage live />);
    fireEvent.click(await screen.findByRole("button", { name: "Run now" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("button", { name: "Run now" })).toBeTruthy();
    expect(screen.queryByText(/Worst-case cost/)).toBeNull();
    expect(runCalls(f)).toHaveLength(1);
  });

  it("shows a fixed sentence for an odd answer, never the body", async () => {
    stub(() => reply({ started: false, quote: { ...quote, prompt: "secret idea" } }));
    render(<RunsPage live />);
    fireEvent.click(await screen.findByRole("button", { name: "Run now" }));
    expect((await screen.findByText(/Run now is not available/)).closest("[role=status]")).toBeTruthy();
    expect(screen.queryByText(/secret idea/)).toBeNull();
  });
});
