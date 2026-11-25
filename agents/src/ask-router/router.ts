import { logFailure } from "../brief/log";
import type { MissInput } from "../capability/schema";
import type { Embedder } from "../ledger/embed";
import type { Choose } from "./choose";
import type { ExampleIndex } from "./examples";
import { matchKeywords, type RouteId } from "./keywords";
import { NEAREST_DEFAULTS, nearestWidget, type NearestOpts } from "./nearest";

/**
 * Founder chat step 6: the ask-first router. Stage 1 is the keyword map (free), stage 2 the nearest labelled example (one embed call),
 * stage 3 one no-tool model call over a fixed enum. The first stage that decides wins. A "none" from any stage counts one capability
 * miss (`router_none`, ids only). A fallback, an error or an ask no stage could decide answers "none" without a miss: those are
 * router failures, not product gaps. Nothing here throws, and the only log line is ids and enums, never the ask.
 */
export type RouteStage = 1 | 2 | 3;
export type RouteOutcome = "hit" | "none" | "fallback" | "error" | "unrouted";
export type RouteResult = { widgetId: RouteId; stage: RouteStage; outcome: RouteOutcome };

export const ROUTER_MISS: MissInput = { widgetGroup: "none", closestWidgetId: "none", reason: "router_none" };

export type RouterDeps = {
  /** Stage 2 runs only with both an embedder and an index in the same space. */
  embed?: Embedder;
  /** Lazy so the examples are embedded once, on the first ask that reaches stage 2. Null means no index. */
  index?: () => Promise<ExampleIndex | null>;
  choose?: Choose;
  recordMiss?: (projectId: string) => Promise<void>;
  nearest?: NearestOpts;
  log?: (line: Record<string, unknown>) => void;
};

const defaultLog = (line: Record<string, unknown>) => console.info(JSON.stringify(line));

async function stageTwo(ask: string, d: RouterDeps): Promise<RouteId | null> {
  if (!d.embed || !d.index) return null;
  try {
    const idx = await d.index();
    if (!idx) return null;
    const [q] = await d.embed([ask], "query");
    return q ? nearestWidget(q, d.embed.space, idx, d.nearest ?? NEAREST_DEFAULTS) : null;
  } catch (e) {
    logFailure("router.nearest", e);
    return null;
  }
}

async function stageThree(ask: string, d: RouterDeps, signal?: AbortSignal): Promise<RouteResult | null> {
  if (!d.choose) return null;
  const r = await d.choose(ask, signal).catch((e: unknown) => { logFailure("router.choose", e); return { error: "threw" as const }; });
  if ("widgetId" in r) return { widgetId: r.widgetId, stage: 3, outcome: r.widgetId === "none" ? "none" : "hit" };
  return { widgetId: "none", stage: 3, outcome: r.error === "fallback" ? "fallback" : "error" };
}

async function decide(ask: string, d: RouterDeps, signal?: AbortSignal): Promise<RouteResult> {
  const kw = matchKeywords(ask);
  if (kw) return { widgetId: kw, stage: 1, outcome: "hit" };
  const nn = await stageTwo(ask, d);
  if (nn) return { widgetId: nn, stage: 2, outcome: nn === "none" ? "none" : "hit" };
  return (await stageThree(ask, d, signal)) ?? { widgetId: "none", stage: 2, outcome: "unrouted" };
}

export async function route(projectId: string, ask: string, d: RouterDeps, signal?: AbortSignal): Promise<RouteResult> {
  const res = await decide(ask, d, signal);
  if (res.outcome === "none" && d.recordMiss) {
    try { await d.recordMiss(projectId); } catch (e) { logFailure("router.miss", e); }
  }
  (d.log ?? defaultLog)({ msg: "route", stage: res.stage, outcome: res.outcome, widgetId: res.widgetId });
  return res;
}
