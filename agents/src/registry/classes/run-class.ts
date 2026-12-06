import type { RegistryEntry, RegistryRunType } from "../schema";
import { CLASS_PACKS, classOrNull, entriesFor, packRef, PACK_REF_RE } from "./index";
import type { BusinessClass, ClassPack } from "./schema";

/**
 * C3 of ADR #179: every run path that picks registry entries (Listener sources, visibility engines, insight tools, widgets) asks this module
 * what the project's class allows, instead of reading the full registry. The class comes from ProjectStore.businessClass, and the allow list
 * from `entriesFor`, so a pack can only ever narrow what a run uses.
 * C4: no run sees a null class. A project still in onboarding without a confirmed class is refused (the Guide asks first); any other
 * classless project is backfilled to b2c (Q13, ProjectStore.backfillClass, logged as `backfill`). A resumed run passes the pack ref it
 * started under, so a class change never alters an open run.
 */

export type RunClassErrorCode = "class_unconfirmed" | "no_project" | "bad_pack_ref" | "pack_stale";
/** A run that cannot know its class stops here (fail closed). The message holds the code only, never a project id. */
export class RunClassError extends Error {
  constructor(readonly code: RunClassErrorCode) { super(`run class: ${code}`); this.name = "RunClassError"; }
}

/** What a run of one project may use. `allowed` holds registry ids (`replay`, `linkup:forum`, `openai`, `searchEvidence`, `widget:kpis`). */
export type RunClass = { cls: BusinessClass; packRef: string; allowed: ReadonlySet<string> };
export type ClassReader = { businessClass(projectId: string): Promise<BusinessClass | null> };
/** The class reads a run needs: the stored class, and the Q13 backfill (ProjectStore has both). */
export type ClassSource = ClassReader & { backfillClass(projectId: string, now: Date): Promise<BusinessClass | null> };
export type ClassGateDeps = {
  projects: ClassSource;
  /** True while the project's onboarding is still open: its class waits for the founder's confirm_class, so it is never backfilled. */
  onboardingActive?: (projectId: string) => Promise<boolean>;
  clock?: () => Date;
};
/** `packRef`: the ref an open run started under (app.runs.pack_ref). A resume passes it so the run keeps its first pack. */
export type RunClassResolver = (projectId: string, runType: RegistryRunType, o?: { packRef?: string }) => Promise<RunClass>;
type Packs = Record<BusinessClass, ClassPack>;

/** The run kinds of onboarding itself: they run before the class is confirmed, so they read it without a backfill. */
export const ONBOARDING_RUN_KINDS: ReadonlySet<string> = new Set(["onboarding_turn", "brief"]);

/** The one place a stored class becomes the class a run uses. A read error throws: the run path fails closed. */
export async function classForRun(d: ClassGateDeps, projectId: string): Promise<BusinessClass> {
  const stored = await d.projects.businessClass(projectId);
  if (stored) return stored;
  if (d.onboardingActive && (await d.onboardingActive(projectId))) throw new RunClassError("class_unconfirmed");
  const cls = await d.projects.backfillClass(projectId, (d.clock ?? (() => new Date()))());
  if (!cls) throw new RunClassError("no_project");
  return cls;
}

/** The class of a stored pack ref, when its version is the one in code. We keep no old pack versions, so a stale ref fails closed. */
export function classOfRef(ref: string, packs: Packs = CLASS_PACKS): BusinessClass {
  if (!PACK_REF_RE.test(ref)) throw new RunClassError("bad_pack_ref");
  const [id, v] = ref.split("@");
  const cls = classOrNull(id);
  if (!cls) throw new RunClassError("bad_pack_ref");
  if (packs[cls].version !== Number(v)) throw new RunClassError("pack_stale");
  return cls;
}

/**
 * The class and pack version a run records in `app.runs.pack_ref` when it starts. Onboarding runs read the class as stored and write no
 * ref while it is not confirmed; every other run goes through `classForRun`. A read error throws: the caller decides what to drop.
 */
export async function packRefFor(d: ClassGateDeps, projectId: string, runKind: string, packs: Packs = CLASS_PACKS): Promise<string | undefined> {
  if (ONBOARDING_RUN_KINDS.has(runKind)) {
    const cls = await d.projects.businessClass(projectId);
    return cls ? packRef(cls, packs) : undefined;
  }
  return packRef(await classForRun(d, projectId), packs);
}

/**
 * Resolves the class of a project once per run. A class read that throws rejects the run path (fail closed): no run falls back to the full
 * registry. `entries` is the registry loaded at boot.
 */
export function createRunClassResolver(o: { projects: ClassSource; entries: readonly RegistryEntry[]; packs?: Packs; onboardingActive?: ClassGateDeps["onboardingActive"]; clock?: () => Date }): RunClassResolver {
  const packs = o.packs ?? CLASS_PACKS;
  return async (projectId, runType, run) => {
    const cls = run?.packRef !== undefined ? classOfRef(run.packRef, packs) : await classForRun(o, projectId);
    const allowed = new Set(entriesFor([...o.entries], cls, runType, packs).map((e) => e.id));
    return { cls, packRef: packRef(cls, packs), allowed };
  };
}

/** Keeps the items whose registry id the run's class allows, in order, and counts the rest. */
export function keepAllowed<T>(items: readonly T[], idOf: (t: T) => string, allowed: ReadonlySet<string>): { kept: T[]; dropped: number } {
  const kept = items.filter((t) => allowed.has(idOf(t)));
  return { kept, dropped: items.length - kept.length };
}
