import { z } from "zod";
import type { GscConfig, GscTransport } from "../seo/gsc/auth";
import { listAccessibleProperties } from "../seo/gsc/properties";
import type { ProjectStore } from "./store";

export class GscNotConfiguredError extends Error {
  readonly code = "gsc_not_configured";
  constructor() { super("Search Console is not configured"); }
}
export class GscPropertyNotAccessibleError extends Error {
  readonly code = "gsc_property_not_accessible";
  constructor() { super("The Search Console service account cannot see that property"); }
}
export class GscUpstreamError extends Error {
  readonly code = "upstream_error";
  constructor() { super("Search Console request failed"); }
}
export class ProjectNotFoundError extends Error {
  readonly code = "project_not_found";
  constructor() { super("Unknown project"); }
}

const siteUrl = z.string().url().max(2000).refine((u) => /^https?:\/\//i.test(u), "http(s) only");
const property = z.string().min(1).max(300).regex(/^(sc-domain:[a-z0-9.-]+|https?:\/\/\S+)$/i);

export type ProjectSiteDeps = {
  store: ProjectStore;
  /** The sourceUrl of the project's latest Brief, if any. */
  latestBriefUrl: (projectId: string) => Promise<string | undefined>;
  config: GscConfig;
  transport: GscTransport;
};

export function createProjectSiteService(d: ProjectSiteDeps) {
  return {
    /** The stored site_url, else the latest Brief's url. */
    async siteUrl(projectId: string): Promise<string | undefined> {
      return (await d.store.site(projectId)).siteUrl ?? (await d.latestBriefUrl(projectId));
    },
    /** What the project's site settings show: the stored url, else the Brief's (and which), and the stored property. */
    async view(projectId: string): Promise<{ siteUrl?: string; siteUrlSource: "stored" | "brief" | "none"; gscProperty?: string }> {
      const stored = await d.store.site(projectId);
      const brief = stored.siteUrl ? undefined : await d.latestBriefUrl(projectId);
      const url = stored.siteUrl ?? brief;
      return { ...(url ? { siteUrl: url } : {}), siteUrlSource: stored.siteUrl ? "stored" : brief ? "brief" : "none", ...(stored.gscProperty ? { gscProperty: stored.gscProperty } : {}) };
    },
    async setSiteUrl(projectId: string, url: string | null): Promise<void> {
      const v = url === null ? null : siteUrl.parse(url);
      if (!(await d.store.setSite(projectId, { siteUrl: v }))) throw new ProjectNotFoundError();
    },
    async gscProperty(projectId: string): Promise<string | undefined> {
      return (await d.store.site(projectId)).gscProperty;
    },
    /** Only a property the service account can see may be stored. null clears it. */
    async setGscProperty(projectId: string, value: string | null): Promise<void> {
      let v: string | null = null;
      if (value !== null) {
        v = property.parse(value);
        if (!d.config.configured) throw new GscNotConfiguredError();
        // A Google failure is its own error: the message of the original is dropped, it can echo request details.
        const visible = await listAccessibleProperties(d.config, d.transport).catch(() => { throw new GscUpstreamError(); });
        if (!visible.includes(v)) throw new GscPropertyNotAccessibleError();
      }
      if (!(await d.store.setSite(projectId, { gscProperty: v }))) throw new ProjectNotFoundError();
    },
  };
}
export type ProjectSiteService = ReturnType<typeof createProjectSiteService>;
