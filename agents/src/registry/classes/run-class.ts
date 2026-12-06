import type { RegistryEntry, RegistryRunType } from "../schema";
import { BACKFILL_CLASS, CLASS_PACKS, entriesFor, packRef } from "./index";
import type { BusinessClass, ClassPack } from "./schema";

/**
 * C3 of ADR #179: every run path that picks registry entries (Listener sources, visibility engines, insight tools, widgets) asks this module
 * what the project's class allows, instead of reading the full registry. The class comes from ProjectStore.businessClass, and the allow list
 * from `entriesFor`, so a pack can only ever narrow what a run uses.
 */

/** The one place a stored class becomes the class a run uses. */
export function resolveRunClass(stored: BusinessClass | null): BusinessClass {
  // TODO(C4): a null class means the founder has not confirmed one yet. Until the confirm step lands it runs as the backfill class (b2c,
  // today's behaviour); C4 replaces this with a refusal or a confirm prompt, so a project never runs a pack nobody chose.
  return stored ?? BACKFILL_CLASS;
}

/** What a run of one project may use. `allowed` holds registry ids (`replay`, `linkup:forum`, `openai`, `searchEvidence`, `widget:kpis`). */
export type RunClass = { cls: BusinessClass; packRef: string; allowed: ReadonlySet<string> };
export type ClassReader = { businessClass(projectId: string): Promise<BusinessClass | null> };
export type RunClassResolver = (projectId: string, runType: RegistryRunType) => Promise<RunClass>;
type Packs = Record<BusinessClass, ClassPack>;

/** The class and pack version a run records in `app.runs.pack_ref` when it starts. A read error throws: the caller decides what to drop. */
export async function packRefFor(projects: ClassReader, projectId: string, packs: Packs = CLASS_PACKS): Promise<string> {
  return packRef(resolveRunClass(await projects.businessClass(projectId)), packs);
}

/**
 * Resolves the class of a project once per run. A class read that throws rejects the run path (fail closed): no run falls back to the full
 * registry. `entries` is the registry loaded at boot.
 */
export function createRunClassResolver(o: { projects: ClassReader; entries: readonly RegistryEntry[]; packs?: Packs }): RunClassResolver {
  const packs = o.packs ?? CLASS_PACKS;
  return async (projectId, runType) => {
    const cls = resolveRunClass(await o.projects.businessClass(projectId));
    const allowed = new Set(entriesFor([...o.entries], cls, runType, packs).map((e) => e.id));
    return { cls, packRef: packRef(cls, packs), allowed };
  };
}

/** Keeps the items whose registry id the run's class allows, in order, and counts the rest. */
export function keepAllowed<T>(items: readonly T[], idOf: (t: T) => string, allowed: ReadonlySet<string>): { kept: T[]; dropped: number } {
  const kept = items.filter((t) => allowed.has(idOf(t)));
  return { kept, dropped: items.length - kept.length };
}
