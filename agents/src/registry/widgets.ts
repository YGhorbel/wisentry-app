import { safeEnabled, type RegistryEntry } from "./schema";
import { SHOWABLE_WIDGET_IDS, WIDGETS_DATA } from "./widgets-data";

/**
 * H26 (#158 D8.1): the widget entries of the registry, built from the mirror in `widgets-data.ts`, and the `studio.visualise` tool entry.
 * A widget only draws data the dashboard contract already returned from our own tables, so it has no host, no env name and no price, and
 * its terms are ok (checked on the date of this brick). The P8 terms check stays on the sources and answer engines that fed that data (D2).
 */
const CHECKED_ON = "2026-11-18";
/** Consumer views, tagged b2c only until arch checks them for b2b2c (#182 P2); every other widget is "all". */
const B2C_ONLY_WIDGETS: readonly string[] = ["persona-cards", "citation-reddit"];

export function widgetEntries(): RegistryEntry[] {
  return WIDGETS_DATA.map((w) => ({
    id: `widget:${w.id}`, kind: "widget", name: `Widget ${w.id}`,
    description: w.studio === "showable"
      ? `Dashboard widget ${w.id} (group ${w.group}); the Studio can draw it in an answer.`
      : `Dashboard widget ${w.id} (group ${w.group}); it opens in the dashboard, not in a Studio answer.`,
    risk: ["read_founder_data"], terms: "ok", termsCheckedOn: CHECKED_ON, envNames: [], hosts: [], access: "read",
    runTypes: ["dev", "internal_test", "customer"], classes: B2C_ONLY_WIDGETS.includes(w.id) ? ["b2c"] : "all", widget: { group: w.group, studio: w.studio }, enabled: safeEnabled(() => true),
  }));
}

/**
 * The v1 Studio router tool (D8.7), listed before it exists so the registry names it from the start. Off in every env: H31 builds it and
 * turns it on for dev runs only. Its input enum will be `SHOWABLE_WIDGET_IDS`; it returns the checked selection only (no data).
 */
export function visualiseToolEntry(): RegistryEntry {
  return {
    id: "studio.visualise", kind: "agent_tool", name: "studio.visualise",
    description: `Picks one Studio-showable widget (${SHOWABLE_WIDGET_IDS.join(", ")}) and a range for a founder question; our code fills the data.`,
    risk: ["read_founder_data"], terms: "ok", termsCheckedOn: CHECKED_ON, envNames: [], hosts: [], access: "read", runTypes: ["dev"], classes: "all",
    note: "reserved for H31; off until Bedrock is cleared and the founder says yes to the live eval",
    enabled: safeEnabled(() => false),
  };
}

const MIRROR = new Map<string, (typeof WIDGETS_DATA)[number]>(WIDGETS_DATA.map((w) => [`widget:${w.id}`, w]));

/**
 * Why the boot assert refuses a widget entry, or undefined: a showable widget the mirror does not mark showable (the v1 tool could pick a
 * widget the Studio cannot draw), or any widget whose id or group the mirror does not hold.
 */
export function widgetRefusal(e: RegistryEntry): string | undefined {
  if (e.kind !== "widget" || !e.widget) return undefined;
  const m = MIRROR.get(e.id);
  if (e.widget.studio === "showable" && m?.studio !== "showable") return `registry entry "${e.id}" is showable but not in the mirror's showable list`;
  if (!m || m.group !== e.widget.group || m.studio !== e.widget.studio) return `registry entry "${e.id}" does not match the widget mirror`;
  return undefined;
}
