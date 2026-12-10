import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import PluginsPage, { metadata as pluginsMeta } from "@/app/studio/plugins/page";
import ScheduledPage, { metadata as scheduledMeta } from "@/app/studio/scheduled/page";
import { StudioListPage } from "@/components/studio/StudioListPage";
import { SAMPLE_PLUGINS, SAMPLE_SCHEDULES } from "@/lib/studio";

vi.mock("next/server", () => ({ connection: async () => {} }));

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const reply = (status: number, body: unknown = {}) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
const stub = (f: ReturnType<typeof vi.fn>) => vi.stubGlobal("fetch", f);

describe("studio lists (UI2)", () => {
  it("shows sample plugins with badges and no fetch when not live", () => {
    const f = reply(200);
    stub(f);
    render(<StudioListPage kind="plugins" live={false} />);
    expect(f).not.toHaveBeenCalled();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Plugins");
    expect(screen.getAllByRole("listitem")).toHaveLength(SAMPLE_PLUGINS.rows.length);
    expect(screen.getAllByText("Configured")).toHaveLength(1);
    expect(screen.getAllByText("Not configured")).toHaveLength(3);
    expect(screen.getByText("Sample data")).toBeTruthy();
    expect(screen.getByText(/^Sample data\. Real rows load/)).toBeTruthy();
  });

  it("shows seven sample schedules, off rows say Not scheduled", () => {
    render(<StudioListPage kind="scheduled" live={false} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Scheduled");
    expect(screen.getAllByRole("listitem")).toHaveLength(SAMPLE_SCHEDULES.rows.length);
    expect(screen.getAllByText("Not scheduled")).toHaveLength(3);
    expect(screen.getAllByText("On")).toHaveLength(4);
    expect(document.querySelectorAll("time[datetime]")).toHaveLength(4);
  });

  it("shows busy skeletons while resolving or loading", () => {
    const { container } = render(<StudioListPage kind="plugins" />);
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThanOrEqual(3);
  });

  it("loads live rows from the gateway", async () => {
    const f = reply(200, { rows: SAMPLE_PLUGINS.rows });
    stub(f);
    render(<StudioListPage kind="plugins" live />);
    expect(await screen.findAllByRole("listitem")).toHaveLength(4);
    expect(f).toHaveBeenCalledWith("/api/studio/plugins", expect.anything());
  });

  it("shows the empty text", async () => {
    stub(reply(200, { rows: [] }));
    render(<StudioListPage kind="scheduled" live />);
    expect(await screen.findByText("No scheduled jobs for this project.")).toBeTruthy();
    cleanup();
    stub(reply(200, { rows: [] }));
    render(<StudioListPage kind="plugins" live />);
    expect(await screen.findByText("No plugins available yet.")).toBeTruthy();
  });

  it.each([
    [404, "Studio only runs in development for now."],
    [503, "The agents server is not configured."],
    [429, "Too many requests. Wait a moment."],
    [502, "Studio could not load this. Try again."],
  ])("maps %i to a plain message", async (status, message) => {
    stub(reply(status, { error: "boom stack trace" }));
    render(<StudioListPage kind="plugins" live />);
    const note = await screen.findByRole("alert");
    expect(note.textContent).toContain(message);
    expect(document.body.textContent).not.toMatch(new RegExp(`\\b${status}\\b|boom|stack`));
  });

  it("retries after a 502", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 502 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ rows: SAMPLE_PLUGINS.rows }), { status: 200 }));
    stub(f);
    render(<StudioListPage kind="plugins" live />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findAllByRole("listitem")).toHaveLength(4);
  });

  it("rejects a row with an extra apiKey field", async () => {
    stub(reply(200, { rows: [{ ...SAMPLE_PLUGINS.rows[0], apiKey: "sk-secret" }] }));
    render(<StudioListPage kind="plugins" live />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Studio could not load this."));
    expect(document.body.textContent).not.toContain("sk-secret");
  });

  it("pages carry noindex, one h1 and fall back to a busy list", () => {
    expect(pluginsMeta.robots).toEqual({ index: false, follow: false });
    expect(scheduledMeta.robots).toEqual({ index: false, follow: false });
    expect(pluginsMeta.title).toBe("Plugins");
    for (const Page of [PluginsPage, ScheduledPage]) {
      // The page suspends on the per-request env read; its fallback is the same list page in skeleton state.
      const { container } = render((Page() as { props: { fallback: React.ReactNode } }).props.fallback);
      expect(within(container).getAllByRole("heading", { level: 1 })).toHaveLength(1);
      expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
      cleanup();
    }
  });
});
