import type { Env } from "../registry/schema";
import { AD_LIBRARIES, type AdLibrary } from "./types";

/**
 * Off until a live transport is wired, which needs the founder's yes: the Microsoft probe, the Meta R5 exception and token, and the Google
 * schema, terms and cost read (#226). While false, every ad-library registry entry is off in every env. Reads env names only, never values.
 */
export const ADLIB_LIVE_WIRED = false;

/** The libraries named in `ADLIB_SOURCES` (comma list, any case); unknown names are ignored. */
export function adLibrariesWanted(env: Env): AdLibrary[] {
  const named = new Set((env.ADLIB_SOURCES ?? "").split(",").map((s) => s.trim().toLowerCase()));
  return AD_LIBRARIES.filter((l) => named.has(l));
}

const set = (v: string | undefined) => !!v?.trim();
const NEEDS: Record<AdLibrary, (env: Env) => boolean> = {
  microsoft: () => true, // public API, no key
  meta: (env) => set(env.META_AD_LIBRARY_TOKEN),
  google: (env) => set(env.ADLIB_GOOGLE_BQ_PROJECT),
};

export const adLibraryConfigured = (lib: AdLibrary, env: Env): boolean => adLibrariesWanted(env).includes(lib) && NEEDS[lib](env);
