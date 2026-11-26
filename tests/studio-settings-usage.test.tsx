// H22: spend in Studio Settings > Usage. Fetch is a fake: no network, no model.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SettingsPage } from "@/components/studio/SettingsPage";
import { SpendUsage } from "@/components/studio/SpendUsage";
import { RUN_CEILINGS_USD, SpendUsageSchema, type SpendUsage as Usage } from "@/lib/studio";

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ITEM = `inb_${"a".repeat(20)}`;
const base: Usage = {
  day: "2026-11-18", month: "2026-11",
  project: { spentUsd: 0.4, capUsd: 1, raiseUsd: 0 }, total: { spentUsd: 2.5, capUsd: 10 },
  monthSpentUsd: 3.2, state: "ok", capItem: null,
};
type Call = [string, RequestInit | undefined];
/** Answers the usage read with each body in turn (the last one repeats) and the decide post with `decide`. */
const fake = (bodies: unknown[], decide: () => Response = () => Response.json({ ok: true, status: "approved" })) => {
  let n = 0;
  return vi.fn(async (url: string) => {
    if (url === "/api/studio/usage") return Response.json(bodies[Math.min(n++, bodies.length - 1)]);
    if (url.startsWith("/api/inbox/")) return decide();
    return Response.json({}, { status: 404 });
  });
};
const calls = (f: ReturnType<typeof fake>) => f.mock.calls as unknown as Call[];
const panel = () => screen.getByRole("region", { name: "Spend" });

describe("SpendUsageSchema (H22)", () => {
  it("accepts the store's shape and rejects stray fields, negatives and bad ids", () => {
    expect(SpendUsageSchema.safeParse(base).success).toBe(true);
    expect(SpendUsageSchema.safeParse({ ...base, capItem: { id: ITEM, actions: ["raise_limit", "wait"] } }).success).toBe(true);
    expect(SpendUsageSchema.safeParse({ ...base, ip: "1.2.3.4" }).success).toBe(false);
    expect(SpendUsageSchema.safeParse({ ...base, monthSpentUsd: -1 }).success).toBe(false);
    expect(SpendUsageSchema.safeParse({ ...base, capItem: { id: "inb_x", actions: ["wait"] } }).success).toBe(false);
  });
  it("holds the founder's per-run ceilings", () => {
    expect(RUN_CEILINGS_USD.map((c) => [c.kind, c.usd])).toEqual([["report", 0.75], ["enrich", 0.25], ["brief", 0.1], ["onboarding", 0.05]]);
  });
});

describe("Settings > Usage spend (H22)", () => {
  it("shows today's spend against both day caps, the raise, this month and the ceilings, from the store only", async () => {
    vi.stubGlobal("fetch", fake([{ ...base, project: { spentUsd: 0.4, capUsd: 2, raiseUsd: 1 } }]));
    render(<SpendUsage />);
    await waitFor(() => expect(within(panel()).getByText("$0.40 of $2.00")).toBeTruthy());
    const p = panel();
    expect(within(p).getByText("$2.50 of $10.00")).toBeTruthy();
    expect(within(p).getByText("+$1.00")).toBeTruthy();
    expect(within(p).getByText("$3.20")).toBeTruthy();
    for (const v of ["$0.75", "$0.25", "$0.10", "$0.05"]) expect(within(p).getByText(v)).toBeTruthy();
    expect(within(p).getAllByRole("progressbar")).toHaveLength(2);
    expect(within(p).queryByRole("button")).toBeNull();
    expect(p.textContent).toContain("2026-11-18");
  });

  it("shows no raise as None", async () => {
    vi.stubGlobal("fetch", fake([base]));
    render(<SpendUsage />);
    await waitFor(() => expect(within(panel()).getByText("None")).toBeTruthy());
  });

  it("shows an empty note when nothing was spent this month", async () => {
    vi.stubGlobal("fetch", fake([{ ...base, project: { spentUsd: 0, capUsd: 1, raiseUsd: 0 }, total: { spentUsd: 0, capUsd: 10 }, monthSpentUsd: 0 }]));
    render(<SpendUsage />);
    await waitFor(() => expect(within(panel()).getByText(/No spend recorded this month/)).toBeTruthy());
  });

  it("shows an empty state and no number when the read fails or the body is bad", async () => {
    for (const f of [vi.fn(async () => Response.json({}, { status: 502 })), vi.fn(async () => Response.json({ ...base, extra: 1 })), vi.fn(async () => { throw new Error("down"); })]) {
      vi.stubGlobal("fetch", f);
      render(<SpendUsage />);
      await waitFor(() => expect(within(panel()).getByText("Spend is not available right now.")).toBeTruthy());
      expect(panel().textContent).not.toMatch(/\$\d/);
      cleanup();
    }
  });

  it("at the project cap offers raise and wait, and the raise answers the open cap item", async () => {
    const capped = { ...base, project: { spentUsd: 1, capUsd: 1, raiseUsd: 0 }, state: "project_cap", capItem: { id: ITEM, actions: ["raise_limit", "wait"] } };
    const raised = { ...base, project: { spentUsd: 1, capUsd: 2, raiseUsd: 1 } };
    const f = fake([capped, raised]);
    vi.stubGlobal("fetch", f);
    render(<SpendUsage />);
    const raise = await screen.findByRole("button", { name: "Raise limit (+$1 today)" });
    expect(screen.getByRole("button", { name: "Wait" })).toBeTruthy();
    expect(within(panel()).getByText(/This project reached its \$1\.00 limit for today/)).toBeTruthy();
    fireEvent.click(raise);
    await waitFor(() => expect(within(panel()).getByText("$1.00 of $2.00")).toBeTruthy());
    const post = calls(f).find(([u]) => u.startsWith("/api/inbox/"))!;
    expect(post[0]).toBe(`/api/inbox/${ITEM}/decide`);
    expect(post[1]?.method).toBe("POST");
    expect(JSON.parse(String(post[1]?.body))).toEqual({ action: "raise_limit" });
    expect(screen.getByRole("status").textContent).toMatch(/raised by \$1 for today/i);
    expect(screen.queryByRole("button", { name: /Raise limit/ })).toBeNull();
  });

  it("wait answers the item with wait", async () => {
    const f = fake([{ ...base, state: "project_cap", capItem: { id: ITEM, actions: ["raise_limit", "wait"] } }], () => Response.json({ ok: true, status: "declined" }));
    vi.stubGlobal("fetch", f);
    render(<SpendUsage />);
    fireEvent.click(await screen.findByRole("button", { name: "Wait" }));
    await waitFor(() => expect(calls(f).some(([u]) => u.startsWith("/api/inbox/"))).toBe(true));
    const post = calls(f).find(([u]) => u.startsWith("/api/inbox/"))!;
    expect(JSON.parse(String(post[1]?.body))).toEqual({ action: "wait" });
  });

  it("says so when the answer cannot be saved", async () => {
    vi.stubGlobal("fetch", fake([{ ...base, state: "project_cap", capItem: { id: ITEM, actions: ["raise_limit", "wait"] } }], () => Response.json({ error: "failed" }, { status: 502 })));
    render(<SpendUsage />);
    fireEvent.click(await screen.findByRole("button", { name: "Raise limit (+$1 today)" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/could not save/i));
    expect(screen.getByRole("button", { name: "Raise limit (+$1 today)" })).toBeTruthy();
  });

  it("at the project cap with no refused run shows the state only", async () => {
    vi.stubGlobal("fetch", fake([{ ...base, project: { spentUsd: 1, capUsd: 1, raiseUsd: 0 }, state: "project_cap", capItem: null }]));
    render(<SpendUsage />);
    await waitFor(() => expect(within(panel()).getByText(/This project reached its \$1\.00 limit for today/)).toBeTruthy());
    expect(within(panel()).queryByRole("button")).toBeNull();
    expect(within(panel()).getByText(/raise or wait is offered here/i)).toBeTruthy();
  });

  it("at the total cap offers wait only, even if the item still offers a raise", async () => {
    vi.stubGlobal("fetch", fake([{ ...base, total: { spentUsd: 10, capUsd: 10 }, state: "total_cap", capItem: { id: ITEM, actions: ["raise_limit", "wait"] } }]));
    render(<SpendUsage />);
    expect(await screen.findByRole("button", { name: "Wait" })).toBeTruthy();
    expect(within(panel()).getByText(/Wisentry reached its overall limit of \$10\.00 for today/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Raise/ })).toBeNull();
  });
});

describe("Settings page with spend (H22)", () => {
  it("keeps one h1 and puts Spend inside the Usage section", async () => {
    vi.stubGlobal("fetch", fake([base]));
    render(<SettingsPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const usage = screen.getByRole("region", { name: "Usage" });
    await waitFor(() => expect(within(usage).getByRole("region", { name: "Spend" })).toBeTruthy());
  });
});
