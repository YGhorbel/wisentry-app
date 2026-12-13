import type { Brief } from "../brief/schema";
import type { BusinessClass } from "../registry/classes";
import { guessClass, orderClasses } from "./class-guess";
import type { Plan } from "./planner";
import { OBJECTIVES, type Chip } from "./schema";

const label = (o: string) => o.charAt(0).toUpperCase() + o.slice(1);
const OBJECTIVE_LABELS: Record<(typeof OBJECTIVES)[number], string> = {
  "audience discovery": "Find my audience", demand: "Measure demand", competitors: "Understand competitors", countries: "Pick countries",
};

/** Quick replies come from code: templates per question, never model output. Tapping one sends a structured turn, so it costs no tokens. */
/** C4: the class chips and the founder's side of the transcript when one is tapped. */
export const CLASS_LABEL: Record<BusinessClass, string> = { b2c: "Consumers (B2C)", b2b: "Businesses (B2B)", b2b2c: "Businesses that serve consumers (B2B2C)" };

export function chipsFor(p: Plan, _brief: Brief): Chip[] {
  switch (p.action) {
    case "confirmSite":
      return [{ id: "site-yes", label: "Yes, that's right", send: { action: "confirm_site" } }, { id: "site-no", label: "Not quite", send: { action: "reject_site" } }];
    case "confirmClass":
      return orderClasses(guessClass(_brief)).map((c) => ({ id: `class-${c}`, label: CLASS_LABEL[c], send: { action: "confirm_class" as const, class: c } }));
    case "offerContinue":
      return [{ id: "continue", label: "Save my Brief as it is", send: { continue: true } }]; // same words as the web UI (src/components/onboarding/copy.ts)
    case "ask": {
      if (p.field === "objective") return OBJECTIVES.map((o) => ({ id: `obj-${o}`, label: OBJECTIVE_LABELS[o] ?? label(o), send: { edit: { field: "objective" as const, value: o } } }));
      if (p.field === "product") return [];
      return [{ id: `skip-${p.field}`, label: "Skip this", send: { action: "skip" } }];
    }
    default:
      return [];
  }
}
