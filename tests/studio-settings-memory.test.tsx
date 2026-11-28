// H13: Settings > "What Wisentry remembers" reads the decision log in dev. Fetch is a fake: no network, no model.
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SettingsPage } from "@/components/studio/SettingsPage";
import { SAMPLE_MEMORY, SECTION_LABEL, type DecisionRow } from "@/lib/studio";

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const INB = `inb_${"a".repeat(20)}`;
const RPT = `rpt_${"b".repeat(20)}`;
const rows: DecisionRow[] = [
  { source: "inbox", id: INB, at: "2026-11-18T09:00:00.000Z", gate: "quote", status: "approved" },
  { source: "report_feedback", id: "12", at: "2026-11-17T09:00:00.000Z", reportId: RPT, sectionId: "audience", value: "down", reason: "unclear" },
  { source: "brief", id: "7", at: "2026-11-16T09:00:00.000Z", version: 3, createdBy: "user" },
];
/** Answers the memory read with `memory`; every other Settings read fails, as it does without config. */
const fake = (memory: () => Response) => vi.fn(async (url: string) => (url === "/api/studio/memory" ? memory() : Response.json({}, { status: 503 })));
const section = () => screen.getByRole("region", { name: "What Wisentry remembers" });

describe("Settings memory, live decision log (H13)", () => {
  it("shows each decision with its fixed label, day and source, and no Sample badge, edit or delete", async () => {
    const f = fake(() => Response.json({ rows }));
    vi.stubGlobal("fetch", f);
    render(<SettingsPage />);
    await waitFor(() => expect(within(section()).getByText("Approved a quote")).toBeTruthy());
    const s = section();
    expect(within(s).getByText("Marked a report section unclear")).toBeTruthy();
    expect(within(s).getByText(`Section: ${SECTION_LABEL.audience}`)).toBeTruthy();
    expect(within(s).getByText("You edited the Brief")).toBeTruthy();
    expect(within(s).getByText("Brief version 3")).toBeTruthy();
    expect(within(within(s).getByRole("list")).getAllByRole("listitem")).toHaveLength(3);
    expect(s.querySelector('time[datetime="2026-11-18T09:00:00.000Z"]')?.textContent).toBe("2026-11-18");
    expect(within(s).queryByText("Sample data")).toBeNull();
    expect(within(s).queryByRole("button")).toBeNull();
    expect(within(s).queryByRole("textbox")).toBeNull();
    expect(s.textContent).not.toMatch(/PLACEHOLDER|\[SAMPLE\]/);
    expect(f.mock.calls.some((c) => (c as unknown[])[0] === "/api/studio/memory")).toBe(true);
  });

  it("renders no id from a row, only fixed labels and the day", async () => {
    vi.stubGlobal("fetch", fake(() => Response.json({ rows })));
    render(<SettingsPage />);
    await waitFor(() => expect(within(section()).getByText("Approved a quote")).toBeTruthy());
    const text = section().textContent ?? "";
    for (const id of [INB, RPT, "inb_", "rpt_", "audience", "report_feedback", "createdBy"]) expect(text).not.toContain(id);
  });

  it("keeps the sample, with its label, when a row carries free text", async () => {
    vi.stubGlobal("fetch", fake(() => Response.json({ rows: [{ ...rows[0], detail: { note: "my secret idea" } }] })));
    render(<SettingsPage />);
    await waitFor(() => expect(within(section()).getByText(SAMPLE_MEMORY.items[0]!.text)).toBeTruthy());
    expect(section().textContent).not.toContain("my secret idea");
    expect(within(section()).getByText("Sample data")).toBeTruthy();
  });

  it("shows an empty note when nothing has been decided yet", async () => {
    vi.stubGlobal("fetch", fake(() => Response.json({ rows: [] })));
    render(<SettingsPage />);
    await waitFor(() => expect(within(section()).getByText(/No decisions yet/)).toBeTruthy());
    expect(within(section()).queryByText("Sample data")).toBeNull();
  });

  it("keeps the sample and its Sample label without config (503), outside dev (404) or on 403", async () => {
    for (const status of [503, 404, 403]) {
      const f = fake(() => Response.json({ error: "Not available" }, { status }));
      vi.stubGlobal("fetch", f);
      render(<SettingsPage />);
      await waitFor(() => expect(f.mock.calls.some((c) => (c as unknown[])[0] === "/api/studio/memory")).toBe(true));
      const s = section();
      expect(within(s).getByText("Sample data")).toBeTruthy();
      expect(within(within(s).getByRole("list")).getAllByRole("listitem")).toHaveLength(SAMPLE_MEMORY.items.length);
      expect(within(s).getByText(SAMPLE_MEMORY.items[0]!.text)).toBeTruthy();
      cleanup();
    }
  });

  it("keeps the sample when the fetch throws", async () => {
    vi.stubGlobal("fetch", fake(() => { throw new Error("down"); }));
    render(<SettingsPage />);
    await waitFor(() => expect(within(section()).getByText("Sample data")).toBeTruthy());
    expect(within(section()).getByText(SAMPLE_MEMORY.items[0]!.text)).toBeTruthy();
  });
});
