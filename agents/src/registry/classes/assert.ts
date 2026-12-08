import { spendCapsFromEnv } from "../../spend/config";
import type { RegistryEntry } from "../schema";
import { SHOWABLE_WIDGET_IDS, WIDGETS_DATA } from "../widgets-data";
import { ClassPackSchema, PEOPLE_DATA_UNBLOCKED, QUOTE_ABOVE_USD_DEFAULT, type ClassPack, type Trait } from "./schema";

const MIRROR_IDS = new Set<string>(WIDGETS_DATA.map((w) => w.id));
const SHOWABLE = new Set<string>(SHOWABLE_WIDGET_IDS);

/** The one refusal for an entry with `read_people_data` while brick 11 is blocked; run per entry by `assertRegistry`. */
export function peopleDataRefusal(e: RegistryEntry, unblocked = PEOPLE_DATA_UNBLOCKED): string | undefined {
  return !unblocked && e.risk.includes("read_people_data") ? `registry entry "${e.id}" has risk read_people_data, refused until brick 11 is unblocked` : undefined;
}

/**
 * C1 of ADR #179 (D3): refuses the packs at boot, after the per-entry checks, naming ids only. A pack may only narrow: every id it names must
 * be in the registry, tagged for its class and not blocked; its caps and quote gate may not pass the code defaults; people data stays off.
 */
export function assertClassPacks(entries: RegistryEntry[], packs: ClassPack[], peopleDataUnblocked = PEOPLE_DATA_UNBLOCKED): void {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const caps = spendCapsFromEnv({});
  const seen = new Set<string>();
  const traitOwner = new Map<Trait, string>();
  for (const pack of packs) {
    const name = `class pack "${String(pack?.id)}"`;
    // The mirror check runs before the shape check, so a made-up widget gets its own message.
    for (const w of pack?.widgets?.show ?? []) if (!MIRROR_IDS.has(w)) throw new Error(`${name} shows widget "${w}" that is not in the mirror`);
    const parsed = ClassPackSchema.safeParse(pack);
    if (!parsed.success) throw new Error(`${name} is malformed: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`);
    const p = parsed.data;
    if (seen.has(p.id)) throw new Error(`${name} appears twice`);
    seen.add(p.id);

    if (p.data.peopleData.on && !peopleDataUnblocked) throw new Error(`${name} turns people data on, refused until brick 11 is unblocked`);
    if (p.caps.dayProjectUsd > caps.dayProjectUsd || p.caps.monthProjectUsd > caps.projectUsd) throw new Error(`${name} has a cap above the code default`);
    if (!p.plan.objectives.includes(p.plan.defaultObjective)) throw new Error(`${name} has a defaultObjective outside its objectives`);
    if (p.approvals.quoteAboveUsd > QUOTE_ABOVE_USD_DEFAULT) throw new Error(`${name} raises quoteAboveUsd above the code default`);
    for (const c of p.widgets.chips) if (!SHOWABLE.has(c) || !p.widgets.show.includes(c as never)) throw new Error(`${name} has chip "${c}" that is not showable or not shown`);

    const named = [
      ...p.entries.allow.map((id) => {
        if (id.startsWith("widget:")) throw new Error(`${name} lists widget entry "${id}" in entries.allow`);
        return id;
      }),
      ...p.widgets.show.map((w) => `widget:${w}`),
    ];
    for (const id of named) {
      const e = byId.get(id);
      if (!e) throw new Error(`${name} names unknown entry "${id}"`);
      if (e.terms === "blocked") throw new Error(`${name} allows blocked entry "${id}"`);
      if (e.classes !== "all" && !e.classes.includes(p.id)) throw new Error(`registry entry "${id}" is not allowed for class "${p.id}"`);
    }

    for (const t of p.traits) {
      if (traitOwner.has(t) && traitOwner.get(t) !== p.id) throw new Error(`trait "${t}" belongs to more than one class pack`);
      traitOwner.set(t, p.id);
    }
  }
}
