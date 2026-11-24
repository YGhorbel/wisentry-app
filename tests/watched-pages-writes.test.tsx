import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WatchedPages } from "@/components/dashboard/watched-pages";
import { CompetitorsSettings } from "@/components/dashboard/settings-view";
import { SAMPLE_PAGE_WATCHES } from "@/lib/dashboard/gtm-data";
import { WATCH_CAP, watchErrorMessage, type WatchWriteResult } from "@/lib/dashboard/monitor-view";
import type { PageWatchRow, PageWatchView, Sourced } from "@/lib/dashboard/source/types";

afterEach(cleanup);

const ENT = "ent_abcdefghij0123456789";
const PW = "pw_abcdefghij0123456789";
const COMPETITORS = [{ id: ENT, name: "Rival Co" }];
const row = (n: number): PageWatchRow => ({ id: `pw_${String(n).padStart(20, "a")}`, entityId: ENT, url: `https://rival.example.com/p${n}`, status: "active" });
const live = (rows: PageWatchRow[]): Sourced<PageWatchView> => ({ status: "ok", mode: "live", isSample: false, asOf: "2026-11-17T08:00:00.000Z", data: { watches: rows } });
const sample: Sourced<PageWatchView> = { status: "ok", mode: "sample", isSample: true, asOf: "2026-11-17T08:00:00.000Z", data: SAMPLE_PAGE_WATCHES };
type Write = (...a: string[]) => Promise<WatchWriteResult>;
const ok: Write = async () => ({ ok: true });

function setup(rows: PageWatchRow[], over: { add?: Write; remove?: Write } = {}) {
  const add = vi.fn(over.add ?? ok);
  const remove = vi.fn(over.remove ?? ok);
  render(<WatchedPages value={live(rows)} names={{ [ENT]: "Rival Co" }} competitors={COMPETITORS} actions={{ add: add as Write, remove: remove as Write }} />);
  return { add, remove };
}
function openMenu(trigger: HTMLElement) {
  for (const ev of ["pointerDown", "mouseDown", "pointerUp", "mouseUp", "click"] as const) fireEvent[ev](trigger, { button: 0, pointerType: "mouse" });
}
async function submitUrl(url: string) {
  fireEvent.click(screen.getByRole("button", { name: "Add page" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("Page address"), { target: { value: url } });
  await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Add" })); });
  return dialog;
}

describe("watchErrorMessage", () => {
  it("has a plain message for every agents error and every action code", () => {
    for (const r of [
      { ok: false, code: "rejected", error: "duplicate" }, { ok: false, code: "rejected", error: "watch_cap" }, { ok: false, code: "rejected", error: "invalid_url" },
      { ok: false, code: "rejected", error: "https_only" }, { ok: false, code: "rejected", error: "query_not_allowed" }, { ok: false, code: "rejected", error: "banned_host" },
      { ok: false, code: "rejected", error: "not_a_competitor" }, { ok: false, code: "rejected", error: "host_not_competitor" }, { ok: false, code: "rejected", error: "weird" },
      { ok: false, code: "invalid" }, { ok: false, code: "rate_limited" }, { ok: false, code: "unavailable" }, { ok: false, code: "sample" }, { ok: false, code: "bad_data" },
    ] as const) expect(watchErrorMessage(r).length).toBeGreaterThan(10);
    expect(watchErrorMessage({ ok: false, code: "rejected", error: "duplicate" })).toMatch(/already/i);
    expect(watchErrorMessage({ ok: false, code: "rejected", error: "watch_cap" })).toContain(String(WATCH_CAP));
  });
});

describe("WatchedPages writes", () => {
  it("shows the count against one cap constant", () => {
    setup([row(1), row(2)]);
    expect(screen.getByText(`2 of ${WATCH_CAP} pages watched.`)).toBeTruthy();
    expect(WATCH_CAP).toBe(5);
  });

  it("adds a page: sends the competitor and address, then closes the dialog", async () => {
    const { add } = setup([row(1)]);
    await submitUrl("https://rival.example.com/pricing");
    expect(add).toHaveBeenCalledWith(ENT, "https://rival.example.com/pricing");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("blocks an empty address without calling the server", async () => {
    const { add } = setup([row(1)]);
    const dialog = await submitUrl("   ");
    expect(add).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("alert").textContent).toMatch(/enter/i);
  });

  it("blocks an address that is not http or https", async () => {
    const { add } = setup([row(1)]);
    const dialog = await submitUrl("javascript:alert(1)");
    expect(add).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("alert").textContent).toMatch(/address/i);
  });

  it.each([
    ["duplicate", { ok: false, code: "rejected", error: "duplicate" }, /already/i],
    ["watch_cap", { ok: false, code: "rejected", error: "watch_cap" }, new RegExp(`${WATCH_CAP}`)],
    ["invalid url", { ok: false, code: "rejected", error: "invalid_url" }, /address/i],
    ["invalid input", { ok: false, code: "invalid" }, /check/i],
    ["rate limited", { ok: false, code: "rate_limited" }, /too many|wait/i],
    ["upstream 5xx", { ok: false, code: "unavailable" }, /try again/i],
  ])("keeps the dialog open and shows a message for %s", async (_n, result, re) => {
    const { add } = setup([row(1)], { add: async () => result as WatchWriteResult });
    const dialog = await submitUrl("https://rival.example.com/pricing");
    expect(add).toHaveBeenCalledOnce();
    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toMatch(re));
    expect(screen.queryByRole("dialog")).toBeTruthy();
  });

  it("disables Add at the cap and says so", () => {
    setup(Array.from({ length: WATCH_CAP }, (_, i) => row(i + 1)));
    const btn = screen.getByRole("button", { name: "Add page" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(screen.getByText(new RegExp(`You are watching ${WATCH_CAP} of ${WATCH_CAP}`))).toBeTruthy();
  });

  it("removes a page from the row's overflow menu", async () => {
    const { remove } = setup([{ ...row(1), id: PW }]);
    const trigger = screen.getByRole("button", { name: /More actions for rival\.example\.com\/p1/ });
    expect(trigger.className).toMatch(/min-h-11/);
    openMenu(trigger);
    const item = await screen.findByRole("menuitem", { name: "Remove" });
    await act(async () => { fireEvent.click(item); });
    expect(remove).toHaveBeenCalledWith(PW);
  });

  it("shows a message when a remove fails", async () => {
    setup([row(1)], { remove: async () => ({ ok: false, code: "unavailable" }) });
    const trigger = screen.getByRole("button", { name: /More actions/ });
    openMenu(trigger);
    await act(async () => { fireEvent.click(await screen.findByRole("menuitem", { name: "Remove" })); });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/try again/i));
  });

  it("offers Add on an empty live list", () => {
    render(<WatchedPages value={{ status: "empty", mode: "live", reason: "no_data" }} competitors={COMPETITORS} actions={{ add: ok, remove: ok }} />);
    expect(screen.getByRole("button", { name: "Add page" })).toBeTruthy();
  });

  it("says there is no competitor to watch yet when the list of competitors is empty", () => {
    render(<WatchedPages value={live([])} competitors={[]} actions={{ add: ok, remove: ok }} />);
    expect((screen.getByRole("button", { name: "Add page" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/add a competitor first/i)).toBeTruthy();
  });

  it("stays read-only on the built-in sample, with a note", () => {
    render(<WatchedPages value={sample} actions={{ add: ok, remove: ok }} />);
    expect(screen.queryByRole("button", { name: /add|remove|more actions/i })).toBeNull();
    expect(screen.getByText(/sample pages are read-only/i)).toBeTruthy();
  });

  it("stays read-only when no actions are given", () => {
    render(<WatchedPages value={live([row(1)])} />);
    expect(screen.queryByRole("button", { name: /add|more actions/i })).toBeNull();
  });

  it("CompetitorsSettings keeps the sample read-only", () => {
    render(<CompetitorsSettings />);
    expect(screen.queryByRole("button", { name: "Add page" })).toBeNull();
  });
});

describe("write errors are not styled red", () => {
  const notRed = (el: HTMLElement) => expect(el.className).not.toMatch(/destructive|red-|rose-/i);
  it("the add dialog error carries no red or destructive class", async () => {
    setup([row(1)], { add: async () => ({ ok: false, code: "unavailable" }) });
    const dialog = await submitUrl("https://rival.example.com/new");
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toMatch(/try again/i);
    notRed(alert);
  });
  it("the remove error carries no red or destructive class", async () => {
    setup([row(1)], { remove: async () => ({ ok: false, code: "unavailable" }) });
    openMenu(screen.getByRole("button", { name: /More actions/ }));
    await act(async () => { fireEvent.click(await screen.findByRole("menuitem", { name: "Remove" })); });
    notRed(await screen.findByRole("alert"));
  });
});

