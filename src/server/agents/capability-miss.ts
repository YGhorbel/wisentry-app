import { WIDGET_IDS, WIDGET_REGISTRY, type WidgetGroupId, type WidgetId } from "@/lib/dashboard/widget-registry";
import { closest } from "@/lib/studio/intents";
import type { AgentsClientConfig } from "./client";
import type { Session } from "./session";

/**
 * Founder chat step 3: an ask the chat could not answer, as the agents server counts it (POST /studio/capability-misses, app.capability_misses).
 * Ids and enums only (founder answer Q3): never the ask text, a hash of it or the user id in the body.
 */
export type MissInput = { widgetGroup: WidgetGroupId | "none"; closestWidgetId: WidgetId | "none"; reason: "no_match" | "not_showable" | "not_in_class" };

const NONE = { widgetGroup: "none", closestWidgetId: "none" } as const;
const MISS_TIMEOUT_MS = 2_000;

/**
 * `closest` always returns ids: past the words it falls back to the showable widgets, then registry order. So "nothing is close" means
 * the text leaves the whole ranking where text with no words puts it, and then the miss is "none" rather than the first fallback widget.
 */
let fallbackOrder: string | undefined;
function closeTo(text: string): WidgetId | null {
  const order = closest(text, WIDGET_IDS.length);
  fallbackOrder ??= closest("", WIDGET_IDS.length).join(",");
  return order.join(",") === fallbackOrder ? null : order[0] ?? null;
}

/**
 * Pure: the miss for an ask. `unsupported_widget` and `not_in_class` (the project's class hides it) name the matched widget;
 * `unknown_widget` names the closest one, or none.
 */
export function missFor(text: string | null, code: "unknown_widget" | "unsupported_widget" | "not_in_class", widgetId?: WidgetId): MissInput {
  const reason = code === "unsupported_widget" ? "not_showable" : code === "not_in_class" ? "not_in_class" : "no_match";
  const id = widgetId ?? (text ? closeTo(text) : null);
  return id ? { widgetGroup: WIDGET_REGISTRY[id].group, closestWidgetId: id, reason } : { ...NONE, reason };
}

/** Sends one miss to the agents server. Never throws, 2 s timeout, identity from the session; a no-op without agents config. Logs codes only. */
export async function recordCapabilityMiss(cfg: AgentsClientConfig | null, session: Session, miss: MissInput, fetchFn: typeof fetch = fetch): Promise<void> {
  if (!cfg) return;
  const body = { widgetGroup: miss.widgetGroup, closestWidgetId: miss.closestWidgetId, reason: miss.reason };
  try {
    const res = await fetchFn(`${cfg.baseUrl}/studio/capability-misses`, {
      method: "POST", signal: AbortSignal.timeout(MISS_TIMEOUT_MS), body: JSON.stringify(body),
      headers: { authorization: `Bearer ${cfg.token}`, "x-wisentry-user": session.userId, "x-wisentry-project": session.projectId, "content-type": "application/json" },
    });
    if (!res.ok) console.warn("capability miss: not recorded", res.status);
  } catch (e) {
    console.warn("capability miss: not recorded", e instanceof Error ? e.name : "unknown");
  }
}
