import { z } from "zod";
import type { IsInternalOwner } from "../inbox/store";

/**
 * Founder rule Q2 (2026-11-25): internal owners never count in the capability-miss cross-project counts. An internal owner is
 * (a) an owner id listed in INTERNAL_OWNER_IDS (comma-separated, empty by default, so nobody), or (b) any project whose id starts with
 * `pgtest-` (the test rows written to a shared database). A project's id is its slug. Raw miss rows are still recorded: the stores
 * apply the rule when they count (crossProject), never when they write. The ids come from config only and are never logged.
 */
export const INTERNAL_OWNER_IDS_ENV = "INTERNAL_OWNER_IDS";
export const INTERNAL_PROJECT_PREFIX = "pgtest-";

/** The bound of app.projects.owner_user_id (0013). */
const OwnerId = z.string().min(1).max(200);
/** A store's internal project prefix; tests whose own ids all start with pgtest- give a longer one. */
export const InternalProjectPrefix = z.string().min(1).max(200);

/** The listed owner ids: trimmed, blanks and repeats dropped. Throws on an id too long to be an owner id, naming the variable only. */
export function parseInternalOwnerIds(raw: string | undefined): string[] {
  const ids = [...new Set((raw ?? "").split(",").map((s) => s.trim()).filter(Boolean))];
  if (!z.array(OwnerId).safeParse(ids).success) throw new Error(`${INTERNAL_OWNER_IDS_ENV}: every id must be 1 to 200 characters`);
  return ids;
}

export function internalOwnerRule(ids: readonly string[]): IsInternalOwner {
  const set = new Set(ids);
  return (ownerUserId) => set.has(ownerUserId);
}

export const internalOwnerRuleFromEnv = (env: Record<string, string | undefined> = process.env): IsInternalOwner =>
  internalOwnerRule(parseInternalOwnerIds(env[INTERNAL_OWNER_IDS_ENV]));

export const isInternalProject = (projectId: string, prefix: string = INTERNAL_PROJECT_PREFIX) =>
  projectId.startsWith(prefix);
