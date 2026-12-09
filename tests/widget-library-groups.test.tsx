import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { WidgetLibrary } from "@/components/dashboard/widget-library";
import {
  WIDGET_GROUPS,
  WIDGET_IDS,
  WIDGET_REGISTRY,
  listWidgets,
  widgetsInGroup,
  type WidgetId,
} from "@/lib/dashboard/widget-registry";

/** H29 (AF6, ADR #158 D8.3): the All tab shows the 7 question groups as tiles, plus a search over all 34 widgets. */

const SIZE_LABEL = /min \d+×\d+/;

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

afterEach(cleanup);

function renderLibrary(editing = false) {
  const onAdd = vi.fn();
  const onRemove = vi.fn();
  render(
    <WidgetLibrary
      open
      onOpenChange={() => {}}
      added={new Set<WidgetId>()}
      onAdd={onAdd}
      onRemove={onRemove}
      editing={editing}
    />,
  );
  return { onAdd, onRemove };
}

function tile(label: string) {
  return screen.getByRole("button", { name: new RegExp(`^${label.replace(/[?]/g, "\\?")}`) });
}

function titlesIn(list: HTMLElement) {
  return within(list)
    .getAllByRole("listitem")
    .map((li) => li.getAttribute("data-widget-id"));
}

describe("widget library groups (H29)", () => {
  it("shows the 7 group tiles on the All tab, each with its widget count", () => {
    renderLibrary();
    const tiles = within(screen.getByRole("list", { name: "Widget groups" })).getAllByRole("button");
    expect(tiles).toHaveLength(7);
    WIDGET_GROUPS.forEach((g, i) => {
      expect(tiles[i]!.textContent).toContain(g.label);
      expect(tiles[i]!.textContent).toContain(String(widgetsInGroup(g.id).length));
    });
    expect(screen.queryByRole("button", { name: /^Add$/ })).toBeNull();
  });

  it("lists exactly its group when each tile is opened", () => {
    renderLibrary();
    for (const g of WIDGET_GROUPS) {
      fireEvent.click(tile(g.label));
      const list = screen.getByRole("list", { name: g.label });
      expect(titlesIn(list)).toEqual(widgetsInGroup(g.id).map((w) => w.id));
      for (const w of widgetsInGroup(g.id)) expect(within(list).getByText(w.title)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Back to groups/i }));
    }
  });

  it("returns focus to the group tile on Back", () => {
    renderLibrary();
    for (const g of WIDGET_GROUPS) {
      fireEvent.click(tile(g.label));
      fireEvent.click(screen.getByRole("button", { name: /Back to groups/i }));
      expect(document.activeElement).toBe(tile(g.label));
    }
  });

  it("finds every one of the 34 widgets by title from the All tab", () => {
    renderLibrary();
    expect(WIDGET_IDS).toHaveLength(34);
    const search = screen.getByRole("textbox", { name: "Search widgets" });
    for (const id of WIDGET_IDS) {
      fireEvent.change(search, { target: { value: WIDGET_REGISTRY[id].title } });
      const results = screen.getByRole("list", { name: "Search results" });
      expect(titlesIn(results), id).toContain(id);
    }
  });

  it("searches all 34 widgets even from inside a group", () => {
    renderLibrary();
    fireEvent.click(tile(WIDGET_GROUPS[0].label));
    const outside = widgetsInGroup("google")[0]!;
    fireEvent.change(screen.getByRole("textbox", { name: "Search widgets" }), { target: { value: outside.title } });
    expect(titlesIn(screen.getByRole("list", { name: "Search results" }))).toContain(outside.id);
  });

  it("shows no size label outside Edit layout", () => {
    renderLibrary(false);
    expect(document.body.textContent).not.toMatch(SIZE_LABEL);
    fireEvent.click(tile(WIDGET_GROUPS[0].label));
    expect(document.body.textContent).not.toMatch(SIZE_LABEL);
    fireEvent.change(screen.getByRole("textbox", { name: "Search widgets" }), { target: { value: "a" } });
    expect(document.body.textContent).not.toMatch(SIZE_LABEL);
    fireEvent.change(screen.getByRole("textbox", { name: "Search widgets" }), { target: { value: "" } });
    fireEvent.click(screen.getByRole("tab", { name: "Mentions" }));
    expect(document.body.textContent).not.toMatch(SIZE_LABEL);
  });

  it("shows size labels in Edit layout", () => {
    renderLibrary(true);
    fireEvent.click(tile(WIDGET_GROUPS[0].label));
    expect(document.body.textContent).toMatch(SIZE_LABEL);
  });

  it("keeps the page category tabs filtering by category", () => {
    renderLibrary();
    fireEvent.click(screen.getByRole("tab", { name: "Mentions" }));
    expect(titlesIn(screen.getByRole("list", { name: "Mentions widgets" }))).toEqual(
      listWidgets("mentions").map((w) => w.id),
    );
  });

  it("adds a widget from inside a group", () => {
    const { onAdd } = renderLibrary();
    fireEvent.click(tile(WIDGET_GROUPS[0].label));
    fireEvent.click(screen.getAllByRole("button", { name: /^Add$/ })[0]!);
    expect(onAdd).toHaveBeenCalledWith(widgetsInGroup(WIDGET_GROUPS[0].id)[0]!.id);
  });

  it("adds no h1, wraps at 375px and only animates tiles under motion-safe", () => {
    renderLibrary();
    expect(screen.queryAllByRole("heading", { level: 1 })).toHaveLength(0);
    const tiles = within(screen.getByRole("list", { name: "Widget groups" })).getAllByRole("button");
    for (const t of tiles) {
      const cls = t.className.split(/\s+/);
      expect(cls).toContain("min-w-0");
      expect(cls).toContain("w-full");
      expect(cls.some((c) => /^w-\[|^min-w-\[\d/.test(c))).toBe(false);
      for (const c of cls) if (/transition|animate/.test(c)) expect(c.startsWith("motion-safe:"), c).toBe(true);
    }
  });
});
