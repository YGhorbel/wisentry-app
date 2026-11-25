import { z } from "zod";
import { createCollection, type Entry } from "@/lib/collection";
import { PLUGIN_IDS } from "./types";

/** Server-only "How to connect" pages, `content/plugins/<plugin id>.md` (H16). Not part of the `@/lib/studio` barrel, which client code imports. */
const docs = createCollection("plugins", "Plugin page", "Plugins");
const PluginIdSchema = z.enum(PLUGIN_IDS);

/** The page for a known plugin id, or null for anything else (unknown ids, paths, drafts). */
export function getPluginDoc(id: string): Entry | null {
  const parsed = PluginIdSchema.safeParse(id);
  return parsed.success ? docs.get(parsed.data) : null;
}
