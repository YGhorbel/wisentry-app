import { linkupKeyFromEnv } from "../linkup/client";
import { scheduleIdFor as listenerScheduleIdFor } from "../listener/schedule";
import { loadBingConfig } from "../seo/bing/auth";
import { loadGscConfig } from "../seo/gsc/auth";
import { monitorScheduleIdFor } from "../monitor/workflow";
import { pageWatchScheduleIdFor } from "../pagewatch/workflow";
import { bingPullScheduleIdFor, gscPullScheduleIdFor, seoCrawlScheduleIdFor } from "../seo/workflow";
import { loadGa4Config } from "../traffic/ga4/config";
import { visScheduleIdFor } from "../visibility/workflow";

/** Studio read-only lists (brick ST3). Shapes match `ScheduleRow` and `PluginRow` in `src/lib/studio/types.ts`. Nothing here writes, and no row carries a key, path, token or env value. */
export const SCHEDULE_JOBS = ["listener", "visibility", "page_watch", "monitor", "seo_crawl", "gsc_pull", "bing_pull"] as const;
export type ScheduleJob = (typeof SCHEDULE_JOBS)[number];
export type ScheduleRow = { job: ScheduleJob; kind: "system"; label: string; status: "on" | "off"; nextRunAt: string | null };

/** Only what is read from a Mastra schedule: `mastra.schedules` satisfies this. */
export type ScheduleReader = { get(id: string): Promise<{ status?: string; nextFireAt?: number } | null | undefined> };

const JOBS: Record<ScheduleJob, { label: string; id: (projectId: string) => string }> = {
  listener: { label: "Listener: new posts and threads", id: listenerScheduleIdFor },
  visibility: { label: "AI visibility runs", id: visScheduleIdFor },
  page_watch: { label: "Competitor page watch", id: pageWatchScheduleIdFor },
  monitor: { label: "Monitor and alerts", id: monitorScheduleIdFor },
  seo_crawl: { label: "SEO crawl", id: seoCrawlScheduleIdFor },
  gsc_pull: { label: "Search Console pull", id: gscPullScheduleIdFor },
  bing_pull: { label: "Bing Webmaster pull", id: bingPullScheduleIdFor },
};

/** The project's seven system jobs: on when its Mastra schedule exists and is active, with the next fire time. Workflow schedule ids are looked up as `schedule_<id>`. */
export async function listSchedules(reader: ScheduleReader, projectId: string): Promise<ScheduleRow[]> {
  return Promise.all(SCHEDULE_JOBS.map(async (job) => {
    const s = await reader.get(`schedule_${JOBS[job].id(projectId)}`);
    const on = !!s && s.status === "active";
    const nextRunAt = on && typeof s.nextFireAt === "number" && Number.isFinite(s.nextFireAt) ? new Date(s.nextFireAt).toISOString() : null;
    return { job, kind: "system" as const, label: JOBS[job].label, status: on ? ("on" as const) : ("off" as const), nextRunAt };
  }));
}

export const PLUGIN_IDS = ["gsc", "bing", "ga4", "linkup"] as const;
export type PluginId = (typeof PLUGIN_IDS)[number];
export type PluginRow = { id: PluginId; name: string; description: string; status: "configured" | "not_configured" };

type Env = Record<string, string | undefined>;

/** Configured or not, for the four integrations that exist. The loaders never throw and the result keeps only a boolean, so the key, its path and the env names never leave this function. */
export function listPlugins(env: Env, readFile: (path: string) => string): PluginRow[] {
  const safe = (f: () => boolean) => { try { return f(); } catch { return false; } };
  const on: Record<PluginId, boolean> = {
    gsc: safe(() => loadGscConfig(env, readFile).configured),
    bing: safe(() => loadBingConfig(env).configured),
    ga4: safe(() => loadGa4Config(env, readFile).configured),
    linkup: safe(() => !!linkupKeyFromEnv(env)),
  };
  const meta: Record<PluginId, { name: string; description: string }> = {
    gsc: { name: "Search Console", description: "Search queries and clicks for your site." },
    bing: { name: "Bing Webmaster Tools", description: "Bing search and link counts for your site." },
    ga4: { name: "Google Analytics 4", description: "Visits that come from AI assistants." },
    linkup: { name: "Linkup", description: "Web source for forum, community, review and news posts." },
  };
  return PLUGIN_IDS.map((id) => ({ id, ...meta[id], status: on[id] ? "configured" : "not_configured" }));
}
