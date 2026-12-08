/**
 * C5 of ADR #179: what Studio shows per project class. The agents server owns the class packs and answers `GET /projects/class` with ids
 * only (`agents/src/projects/class-change.ts`); the copy for a class and its audience lives here, and `tests/class-pack-mirror.test.ts`
 * fails when a pack names a widget, chip or audience noun this file does not know. Next only narrows what it shows with the view: the
 * agents side enforces the pack on every run. A null view (outside development, or before the view loads) filters nothing.
 */
import { z } from "zod";
import { WIDGET_IDS, type WidgetId } from "@/lib/dashboard/widget-registry";
import { INTENTS, matchIntent } from "./intents";
import { ASK_GROUPS, STARTER_PROMPTS } from "./sample";
import { STUDIO_SHOWABLE, isShowable } from "./showable";

export const BUSINESS_CLASSES = ["b2c", "b2b", "b2b2c"] as const;
export type BusinessClass = (typeof BUSINESS_CLASSES)[number];
export const AUDIENCE_NOUNS = ["customers", "buyers", "partners_and_users"] as const;
export type AudienceNoun = (typeof AUDIENCE_NOUNS)[number];

/** Same pattern as the agents `PACK_REF_RE` and migration 0041. */
const PACK_REF_RE = /^(b2c|b2b|b2b2c)@[1-9][0-9]{0,5}$/;
const widgetId = z.custom<WidgetId>((v) => typeof v === "string" && (WIDGET_IDS as string[]).includes(v), "unknown widget id");

export const ClassViewSchema = z.object({
  class: z.enum(BUSINESS_CLASSES).nullable(),
  packRef: z.string().regex(PACK_REF_RE).nullable(),
  audienceNoun: z.enum(AUDIENCE_NOUNS),
  widgets: z.array(widgetId).max(WIDGET_IDS.length),
  chips: z.array(z.enum(STUDIO_SHOWABLE)).max(15),
  briefRerun: z.boolean(),
}).strict();
export type ClassView = z.infer<typeof ClassViewSchema>;

/** The reply to a class change request: the inbox item that waits for the founder's approval. */
export const ClassChangeAccepted = z.object({ itemId: z.string().regex(/^inb_[a-z0-9]{20}$/) }).strict();
export const CLASS_CHANGE_REFUSALS = ["onboarding", "no_class", "same_class", "daily_limit"] as const;
export type ClassChangeRefusal = (typeof CLASS_CHANGE_REFUSALS)[number];

export const CLASS_LABELS: Readonly<Record<BusinessClass, string>> = {
  b2c: "Consumers (B2C)",
  b2b: "Businesses (B2B)",
  b2b2c: "Businesses that serve consumers (B2B2C)",
};
export const AUDIENCE_COPY: Readonly<Record<AudienceNoun, string>> = {
  customers: "customers",
  buyers: "buyers",
  partners_and_users: "partners and users",
};

/** True when the project's class shows this widget. With no view, everything is allowed (today's behaviour). */
export function allowsWidget(view: ClassView | null, id: string): boolean {
  return view === null || (view.widgets as readonly string[]).includes(id);
}

/** The widget ids `closest` may suggest, or undefined for no filter. */
export function allowedSet(view: ClassView | null): ReadonlySet<string> | undefined {
  return view ? new Set<string>(view.widgets) : undefined;
}

/** A showable widget is a chip only when the pack lists it in `chips` too. */
const chipAllowed = (view: ClassView | null, id: WidgetId) =>
  allowsWidget(view, id) && (view === null || !isShowable(id) || (view.chips as readonly string[]).includes(id));

/** The starter chips the class allows: a prompt whose widget the pack hides is dropped. */
export function starterPromptsFor(view: ClassView | null): string[] {
  return STARTER_PROMPTS.filter((p) => {
    const m = matchIntent(p);
    return !m || chipAllowed(view, m.widgetId);
  });
}

const relabel = (text: string, view: ClassView | null) =>
  view ? text.replace(/\bcustomers\b/g, AUDIENCE_COPY[view.audienceNoun]) : text;

/** The home's "You can also ask" groups the class allows, with "customers" said the class's way. */
export function groupsFor(view: ClassView | null): { intentId: string; label: string; question: string }[] {
  return ASK_GROUPS.flatMap((g) => {
    const lead = INTENTS.find((i) => i.id === g.intentId);
    if (lead && !allowsWidget(view, lead.widgetId)) return [];
    return [{ intentId: g.intentId, label: relabel(g.label, view), question: relabel(g.question, view) }];
  });
}
