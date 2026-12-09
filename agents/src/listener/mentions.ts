import { registerApiRoute } from "@mastra/core/server";
import type pg from "pg";
import { z } from "zod";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import type { Post, Signal } from "./post";

/**
 * The board's view of the Listener (A6): the project's newest posts with their label, if classified.
 * Only what the post row already holds (title, url, source, community, days). No post text, no author, no classifier reason.
 */
export type MentionView = {
  id: string; source: string; kind: Post["kind"]; title: string; url: string; community?: string; postedAt?: string; firstSeenAt: string;
  label?: Signal["label"]; intentStrength?: Signal["intentStrength"];
};
export interface MentionReader { recent(projectId: string, limit: number): Promise<MentionView[]> }

const Limit = z.coerce.number().int().min(1).max(200).default(20);

const view = (p: Post, s?: Pick<Signal, "label" | "intentStrength">): MentionView => ({
  id: p.id, source: p.source, kind: p.kind, title: p.title, url: p.url,
  ...(p.community ? { community: p.community } : {}), ...(p.postedAt ? { postedAt: p.postedAt } : {}), firstSeenAt: p.firstSeenAt,
  ...(s ? { label: s.label, intentStrength: s.intentStrength } : {}),
});
const newestFirst = (a: Post, b: Post) => (a.firstSeenAt > b.firstSeenAt ? -1 : a.firstSeenAt < b.firstSeenAt ? 1 : a.id < b.id ? -1 : 1);

/** For tests: reads the given arrays as they are at call time. */
export function memoryMentionReader(posts: Post[], signals: Signal[]): MentionReader {
  return {
    async recent(projectId, limit) {
      const sig = new Map(signals.filter((s) => s.projectId === projectId).map((s) => [s.postId, s]));
      return posts.filter((p) => p.projectId === projectId).sort(newestFirst).slice(0, limit).map((p) => view(p, sig.get(p.id)));
    },
  };
}

const iso = (d: Date | null): string | undefined => (d ? d.toISOString() : undefined);

export function pgMentionReader(pool: pg.Pool): MentionReader {
  return {
    async recent(projectId, limit) {
      const r = await pool.query(
        `SELECT p.id, p.source, p.kind, p.title, p.url, p.community, p.posted_at, p.first_seen_at, s.label, s.intent_strength
         FROM app.listener_posts p LEFT JOIN app.listener_signals s ON s.project_id = p.project_id AND s.post_id = p.id
         WHERE p.project_id = $1 ORDER BY p.first_seen_at DESC, p.id LIMIT $2`,
        [projectId, limit],
      );
      return r.rows.map((x) => ({
        id: x.id, source: x.source, kind: x.kind, title: x.title, url: x.url,
        ...(x.community ? { community: x.community } : {}), ...(x.posted_at ? { postedAt: iso(x.posted_at) } : {}),
        firstSeenAt: (x.first_seen_at as Date).toISOString(),
        ...(x.label ? { label: x.label, intentStrength: x.intent_strength } : {}),
      }));
    },
  };
}

export type MentionRouteDeps = { reader: MentionReader; internalToken: string };

/** GET /monitor/mentions[?limit=1..200]: a read, so it starts nothing and needs no consent entry. */
export function createMentionRoutes(deps: MentionRouteDeps) {
  return [
    registerApiRoute("/monitor/mentions", { method: "GET", handler: async (c) => {
      const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
      if (!id) return c.json({ error: "Forbidden" }, 403);
      const limit = Limit.safeParse(new URL(c.req.url).searchParams.get("limit") ?? undefined);
      if (!limit.success) return c.json({ error: "Invalid request" }, 400);
      try { return c.json({ mentions: await deps.reader.recent(id.projectId, limit.data) }); }
      catch (e) { logFailure("monitor.mentions", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
  ];
}
