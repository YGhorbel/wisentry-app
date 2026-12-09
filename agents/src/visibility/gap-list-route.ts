import { registerApiRoute } from "@mastra/core/server";
import { z } from "zod";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import type { Brief } from "../brief/schema";
import { windows } from "./citations";
import { gapList } from "./gap-list";
import { hostFrom } from "./names";
import type { VisStore } from "./store";

const Range = z.enum(["7", "30", "90"]).transform(Number);
const Engine = z.string().max(40).regex(/^[a-z0-9-]+$/);
const Query = z.object({ range: Range.optional(), engine: Engine.optional() }).strict();
const MAX_ANSWERS = 2000;

export type GapListRouteDeps = {
  store: VisStore;
  /** The latest Brief: the host of its site counts as owned. Optional data: with no Brief only the brand entity's domains are owned. */
  briefs: { latest(projectId: string): Promise<Brief | null> };
  internalToken: string;
  now?: () => Date;
};

/**
 * GET /visibility/gap-list (#177 item 5): the sources the engines cite, labelled owned, earned or competitor, and the questions where a
 * competitor shows and the brand does not. Reads stored answers only (no model, no network). Identity comes only from the gateway; the
 * query is strict. A failure answers 503 with no detail and logs the step and error class only.
 */
export function createGapListRoute(deps: GapListRouteDeps) {
  const now = deps.now ?? (() => new Date());
  return registerApiRoute("/visibility/gap-list", {
    method: "GET",
    handler: async (c) => {
      const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
      if (!id) return c.json({ error: "Forbidden" }, 403);
      const q = Query.safeParse(Object.fromEntries(new URL(c.req.raw.url).searchParams));
      if (!q.success) return c.json({ error: "Invalid request" }, 400);
      const today = now().toISOString().slice(0, 10);
      const days = q.data.range ?? 30;
      const { from } = windows(today, days);
      try {
        const [answers, entities, prompts, brief] = await Promise.all([
          deps.store.readAnswers(id.projectId, { fromDay: from, limit: MAX_ANSWERS, ...(q.data.engine ? { engineId: q.data.engine } : {}) }),
          deps.store.listEntities(id.projectId), deps.store.listPrompts(id.projectId), deps.briefs.latest(id.projectId),
        ]);
        const judged = answers.filter((a) => a.status === "ok" && a.judgeStatus === "judged").map((a) => a.id);
        const mentions = judged.length ? await deps.store.readMentions(id.projectId, judged) : [];
        const site = brief?.sourceUrl ? hostFrom(brief.sourceUrl) : undefined;
        const list = gapList({ answers, mentions, entities, prompts, ownedHosts: site ? [site] : [], today, rangeDays: days });
        return c.json({ today, window: { from, to: today, days }, ...list });
      } catch (e) {
        logFailure("visibility.gap_list", e);
        return c.json({ error: "Unavailable" }, 503);
      }
    },
  });
}
