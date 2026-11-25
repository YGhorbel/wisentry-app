import { WIDGETS_DATA } from "../widgets-data";
import { CHAT_ENTRIES, V1_CHIPS, V1_ENTRIES, V1_RULES } from "./b2c";
import type { ClassPack } from "./schema";

/**
 * b2b2c, version 1: starts as narrow as b2b. Marketplace is its trait (Q2). #182 P2 wants `persona-cards` in its starter set, but says arch
 * must first check that it shows aggregates only (and that `citation-reddit` only counts cited links). Until that check, both stay hidden
 * here and tagged b2c only in the registry; showing one takes a reviewed pack version plus a registry `classes` change.
 */
export const B2B2C_HIDDEN_WIDGETS: readonly string[] = ["persona-cards", "citation-reddit"];

export const B2B2C_PACK: ClassPack = {
  id: "b2b2c",
  version: 1,
  traits: ["marketplace"],
  entries: { allow: [...V1_ENTRIES, ...CHAT_ENTRIES] },
  widgets: { show: WIDGETS_DATA.map((w) => w.id).filter((id) => !B2B2C_HIDDEN_WIDGETS.includes(id)), chips: [...V1_CHIPS] },
  ...V1_RULES,
  labels: { audienceNoun: "partners_and_users" },
};
