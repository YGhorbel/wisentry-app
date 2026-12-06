import { registerApiRoute } from "@mastra/core/server";
import { z } from "zod";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import type { Brief } from "../brief/schema";
import type { LedgerStore } from "../ledger/store";
import { categoryOf, windows } from "./citations";
import { MAX_FACT_CHARS, checkAiClaims, factsFromBrief, type ClaimsJudge, type Fact } from "./claims-check";
import { hostFrom } from "./names";
import type { VisStore } from "./store";
import type { Entity } from "./types";

const Range = z.enum(["7", "30", "90"]).transform(Number);
const Engine = z.string().max(40).regex(/^[a-z0-9-]+$/);
const Query = z.object({ range: Range.optional(), engine: Engine.optional() }).strict();
const MAX_ANSWERS = 500;
/** Newest ledger rows read for site facts; at most this many brand-domain facts are kept. */
const LEDGER_K = 150;
const MAX_LEDGER_FACTS = 40;

export type ClaimsRouteDeps = {
  store: VisStore;
  briefs: { latest(projectId: string): Promise<Brief | null> };
  /** Site facts: observed evidence whose source is on a brand domain. Optional; without it only the Brief counts. */
  ledger?: Pick<LedgerStore, "searchEvidence" | "getEvidence" | "getSources">;
  /** Not wired in the server (no prompt is evaluated for this yet, and a read never spends): every claim is then `not_checked`. */
  judge?: ClaimsJudge;
  internalToken: string;
  now?: () => Date;
};

async function siteFacts(ledger: ClaimsRouteDeps["ledger"], projectId: string, entities: Entity[]): Promise<Fact[]> {
  if (!ledger || !entities.some((e) => e.kind === "brand" && e.domains.length > 0)) return [];
  const ids = (await ledger.searchEvidence(projectId, { k: LEDGER_K, kinds: ["observed"] })).map((r) => r.id);
  if (ids.length === 0) return [];
  const evidence = [...(await ledger.getEvidence(projectId, ids)).values()];
  const sources = await ledger.getSources(projectId, [...new Set(evidence.map((e) => e.sourceId))]);
  const out: Fact[] = [];
  for (const e of evidence) {
    const url = sources.get(e.sourceId)?.url;
    const host = url ? hostFrom(url) : undefined;
    if (!url || !host || categoryOf(host, entities) !== "brand") continue;
    out.push({ id: e.id, text: e.quote.trim().slice(0, MAX_FACT_CHARS), origin: "site", url });
    if (out.length >= MAX_LEDGER_FACTS) break;
  }
  return out;
}

/**
 * GET /visibility/claims (#177 item 2): the brand's AI claims of the window, labelled against the founder's facts. Identity comes only
 * from the gateway; the query is strict. A failure answers 503 with no detail and logs the step and error class only.
 */
export function createClaimsRoute(deps: ClaimsRouteDeps) {
  const now = deps.now ?? (() => new Date());
  return registerApiRoute("/visibility/claims", {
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
        const judged = answers.filter((a) => a.status === "ok" && a.judgeStatus === "judged");
        const mentions = judged.length ? await deps.store.readMentions(id.projectId, judged.map((a) => a.id)) : [];
        const facts = [...factsFromBrief(brief), ...(judged.length ? await siteFacts(deps.ledger, id.projectId, entities) : [])];
        const { rows, counts } = await checkAiClaims({ answers: judged, mentions, entities, prompts, facts, ...(deps.judge ? { judge: deps.judge } : {}) });
        return c.json({ today, window: { from, to: today, days }, checked: Boolean(deps.judge), counts, claims: rows });
      } catch (e) {
        logFailure("visibility.claims", e);
        return c.json({ error: "Unavailable" }, 503);
      }
    },
  });
}
