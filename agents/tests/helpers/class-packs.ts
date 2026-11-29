import { CLASS_PACKS } from "../../src/registry/classes";
import { B2B_PACK } from "../../src/registry/classes/b2b";
import type { BusinessClass, ClassPack } from "../../src/registry/classes/schema";

/** C3 test fixtures. The v1 packs share one entry list, so this b2b pack also drops one Listener source, one engine and one insight tool. */
export const NARROW_OUT = ["linkup:forum", "openai", "getSignals"] as const;
export const NARROW_B2B: ClassPack = { ...B2B_PACK, entries: { allow: B2B_PACK.entries.allow.filter((id) => !(NARROW_OUT as readonly string[]).includes(id)) } };
export const NARROW_PACKS: Record<BusinessClass, ClassPack> = { ...CLASS_PACKS, b2b: NARROW_B2B };
/** A class reader over a fixed map; a missing project reads as null, as ProjectStore.businessClass does. */
export const classReader = (classes: Record<string, BusinessClass | null>) => ({ async businessClass(p: string) { return classes[p] ?? null; } });
