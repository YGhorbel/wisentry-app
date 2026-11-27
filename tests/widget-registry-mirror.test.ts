import { describe, expect, it } from "vitest";
import { WIDGET_GROUPS, WIDGET_IDS, WIDGET_REGISTRY } from "@/lib/dashboard/widget-registry";
import { STUDIO_SHOWABLE } from "@/lib/studio/showable";
import { WIDGET_GROUP_IDS, WIDGETS_DATA } from "../agents/src/registry/widgets-data";

// H26 (#158 D8.1): the Next widget registry is the only owner; agents/src/registry/widgets-data.ts mirrors its ids, groups and showable
// flags. This test fails on any drift, so a change to one side without the other cannot merge.

type Row = { id: string; group: string; studio: string };
type Next = { ids: readonly string[]; groupOf: (id: string) => string | undefined; showable: readonly string[]; groupIds: readonly string[] };

function drift(next: Next, mirror: readonly Row[], mirrorGroups: readonly string[]): string[] {
  const out: string[] = [];
  const mirrorIds = mirror.map((w) => w.id);
  if (mirrorIds.join(",") !== next.ids.join(",")) out.push(`ids differ: next [${next.ids.join(",")}] mirror [${mirrorIds.join(",")}]`);
  for (const w of mirror) {
    const g = next.groupOf(w.id);
    if (g !== undefined && g !== w.group) out.push(`group of ${w.id}: next ${g}, mirror ${w.group}`);
    if ((w.studio === "showable") !== next.showable.includes(w.id)) out.push(`showable flag of ${w.id} differs`);
  }
  for (const id of next.showable) if (!mirrorIds.includes(id)) out.push(`showable ${id} is not in the mirror`);
  if (mirrorGroups.join(",") !== next.groupIds.join(",")) out.push("group ids differ");
  return out;
}

const NEXT: Next = {
  ids: WIDGET_IDS,
  groupOf: (id) => (id in WIDGET_REGISTRY ? WIDGET_REGISTRY[id as keyof typeof WIDGET_REGISTRY].group : undefined),
  showable: STUDIO_SHOWABLE,
  groupIds: WIDGET_GROUPS.map((g) => g.id),
};
const rows = (): Row[] => WIDGETS_DATA.map((w) => ({ ...w }));

describe("widget registry mirror (H26)", () => {
  it("the agents mirror matches the Next registry, the showable set and the groups", () => {
    expect(drift(NEXT, rows(), WIDGET_GROUP_IDS)).toEqual([]);
  });

  it("catches a missing id", () => {
    expect(drift(NEXT, rows().filter((w) => w.id !== "backlinks"), WIDGET_GROUP_IDS).join("\n")).toMatch(/ids differ/);
  });

  it("catches an extra id", () => {
    const extra = [...rows(), { id: "planted-chart", group: "google", studio: "dashboard_only" }];
    expect(drift(NEXT, extra, WIDGET_GROUP_IDS).join("\n")).toMatch(/ids differ/);
  });

  it("catches a changed group", () => {
    const moved = rows().map((w) => (w.id === "share" ? { ...w, group: "google" } : w));
    expect(drift(NEXT, moved, WIDGET_GROUP_IDS)).toEqual(["group of share: next showing-up, mirror google"]);
  });

  it("catches a flipped showable flag, both ways", () => {
    const on = rows().map((w) => (w.id === "persona-cards" ? { ...w, studio: "showable" } : w));
    const off = rows().map((w) => (w.id === "sentiment" ? { ...w, studio: "dashboard_only" } : w));
    expect(drift(NEXT, on, WIDGET_GROUP_IDS)).toEqual(["showable flag of persona-cards differs"]);
    expect(drift(NEXT, off, WIDGET_GROUP_IDS)).toEqual(["showable flag of sentiment differs"]);
  });

  it("catches a changed group list", () => {
    expect(drift(NEXT, rows(), WIDGET_GROUP_IDS.slice(0, 6))).toEqual(["group ids differ"]);
  });
});
