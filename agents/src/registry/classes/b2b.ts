import { WIDGETS_DATA } from "../widgets-data";
import { CHAT_ENTRIES, V1_CHIPS, V1_ENTRIES, V1_RULES } from "./b2c";
import type { ClassPack } from "./schema";

/**
 * b2b, version 1 (ADR #179 recommendation): starts narrow. Company level only (Q5), no people data (Q7), no new providers, the same caps.
 * It hides `persona-cards` and `citation-reddit` (#182 P2): both are consumer views. Widen only through a reviewed pack version.
 */
export const B2B_HIDDEN_WIDGETS: readonly string[] = ["persona-cards", "citation-reddit"];

export const B2B_PACK: ClassPack = {
  id: "b2b",
  version: 1,
  traits: ["saas"],
  entries: { allow: [...V1_ENTRIES, ...CHAT_ENTRIES] },
  widgets: { show: WIDGETS_DATA.map((w) => w.id).filter((id) => !B2B_HIDDEN_WIDGETS.includes(id)), chips: [...V1_CHIPS] },
  ...V1_RULES,
  labels: { audienceNoun: "buyers" },
};
