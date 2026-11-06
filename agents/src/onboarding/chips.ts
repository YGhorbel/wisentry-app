import type { Brief } from "../brief/schema";
import type { Plan } from "./planner";
import { OBJECTIVES, type Chip } from "./schema";

const label = (o: string) => o.charAt(0).toUpperCase() + o.slice(1);
const OBJECTIVE_LABELS: Record<(typeof OBJECTIVES)[number], string> = {
  "audience discovery": "Find my audience", demand: "Measure demand", competitors: "Understand competitors", countries: "Pick countries",
};

/** Quick replies come from code: templates per question, never model output. Tapping one sends a structured turn, so it costs no tokens. */
export function chipsFor(p: Plan, _brief: Brief): Chip[] {
  void _brief;
  switch (p.action) {
    case "confirmSite":
      return [{ id: "site-yes", label: "Yes, that's right", send: { action: "confirm_site" } }, { id: "site-no", label: "Not quite", send: { action: "reject_site" } }];
    case "offerContinue":
      return [{ id: "continue", label: "Continue to workspace", send: { continue: true } }];
    case "ask": {
      if (p.field === "objective") return OBJECTIVES.map((o) => ({ id: `obj-${o}`, label: OBJECTIVE_LABELS[o] ?? label(o), send: { edit: { field: "objective" as const, value: o } } }));
      if (p.field === "product") return [];
      return [{ id: `skip-${p.field}`, label: "Skip this", send: { action: "skip" } }];
    }
    default:
      return [];
  }
}
