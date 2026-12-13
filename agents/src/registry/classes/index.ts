import { runTypesFor, type RegistryEntry, type RegistryRunType } from "../schema";
import { B2B_PACK } from "./b2b";
import { B2B2C_PACK } from "./b2b2c";
import { B2C_PACK } from "./b2c";
import { BUSINESS_CLASSES, type BusinessClass, type ClassPack } from "./schema";

export { BUSINESS_CLASSES, ClassPackSchema, PEOPLE_DATA_UNBLOCKED, type BusinessClass, type ClassPack } from "./schema";

/** The shipped packs, one per class (C1 of ADR #179). */
export const CLASS_PACKS: Record<BusinessClass, ClassPack> = { b2c: B2C_PACK, b2b: B2B_PACK, b2b2c: B2B2C_PACK };

/** The packs in class order; `assertRegistry` checks these at boot. */
export const packList = (): ClassPack[] => BUSINESS_CLASSES.map((c) => CLASS_PACKS[c]);

/** Existing projects get this class silently (Q13); b2c v1 is today's behaviour, so the backfill changes nothing. Applied in C2. */
export const BACKFILL_CLASS: BusinessClass = "b2c";

/**
 * Reads a stored class at a boundary (a DB row, a gateway body). NULL or missing gives null, which fails closed in `entriesFor`. Anything
 * else that is not a known class throws, without echoing the value.
 */
export function classOrNull(v: unknown): BusinessClass | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string" && (BUSINESS_CLASSES as readonly string[]).includes(v)) return v as BusinessClass;
  throw new Error("unknown business class");
}

/** The format of `app.runs.pack_ref` (migration 0041 checks the same pattern): the class and its pack version, for example `b2b@1`. */
export const PACK_REF_RE = /^(b2c|b2b|b2b2c)@[1-9][0-9]{0,5}$/;

/** The pack ref a run records at its start (C3 writes it): the class and the version of the pack it runs under. Open runs keep theirs. */
export function packRef(cls: BusinessClass, packs: Record<BusinessClass, ClassPack> = CLASS_PACKS): string {
  const p = classOrNull(cls) === null ? undefined : packs[cls];
  if (!p) throw new Error("unknown business class");
  return `${p.id}@${p.version}`;
}

/**
 * What one run of a class may use: the registry entries the pack allows (its `entries.allow` plus `widget:<id>` for each shown widget),
 * kept only where the entry's own run types and its terms allow the run type. Registry order is kept. A null class gets nothing.
 * It only ever narrows the registry: an id outside the pack, or one the registry does not hold, never comes back.
 */
export function entriesFor(entries: RegistryEntry[], cls: BusinessClass | null, runType: RegistryRunType,
  packs: Record<BusinessClass, ClassPack> = CLASS_PACKS): RegistryEntry[] {
  if (cls === null) return [];
  const p = packs[cls];
  if (!p) return [];
  const allowed = new Set<string>([...p.entries.allow, ...p.widgets.show.map((w) => `widget:${w}`)]);
  return entries.filter((e) => allowed.has(e.id) && e.terms !== "blocked" && e.runTypes.includes(runType) && runTypesFor(e.terms).includes(runType)
    && (e.classes === "all" || e.classes.includes(cls)));
}
