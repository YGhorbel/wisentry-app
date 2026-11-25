import type { MastraModelConfig } from "@mastra/core/llm";
import { logFailure } from "../brief/log";
import type { CapabilityMissStore } from "../capability/store";
import { embedderFromEnv, type Embedder } from "../ledger/embed";
import { createRouterAgent, makeChoose, routerAgentModel, type Choose } from "./choose";
import { buildIndex, committedExamples, type ExampleIndex } from "./examples";
import { ROUTER_MISS, route, type RouteResult, type RouterDeps } from "./router";

type Env = Record<string, string | undefined>;
export type RouteFn = (projectId: string, text: string, signal?: AbortSignal) => Promise<RouteResult>;

/** The examples are embedded on the first ask that needs them, once. A failed build is forgotten, so the next ask tries again. */
function lazyIndex(embed: Embedder): () => Promise<ExampleIndex | null> {
  let pending: Promise<ExampleIndex> | null = null;
  return () => {
    pending ??= buildIndex(committedExamples(), embed).catch((e: unknown) => { pending = null; throw e; });
    return pending;
  };
}

/** Stage 3 when a model can be named: in free mode that needs a free provider key (the router chain), otherwise none is built. */
function chooseFrom(env: Env, model?: MastraModelConfig): Choose | undefined {
  try { return makeChoose(createRouterAgent(model ?? routerAgentModel(env))); }
  catch (e) { logFailure("router.model", e); return undefined; }
}

/**
 * The server's router: the env's embedder (free mode: the local one, or none), the committed examples, the router model and the
 * capability-miss store. `embed: null` and `model` exist for tests and the eval; nothing here makes a call until an ask arrives.
 */
export function routerFromEnv(d: {
  env?: Env;
  misses: CapabilityMissStore;
  embed?: Embedder | null;
  model?: MastraModelConfig;
  clock?: () => Date;
  log?: RouterDeps["log"];
}): RouteFn {
  const env = d.env ?? process.env;
  const embed = d.embed === null ? undefined : (d.embed ?? embedderFromEnv(env).embedder);
  const clock = d.clock ?? (() => new Date());
  const deps: RouterDeps = {
    embed,
    index: embed ? lazyIndex(embed) : undefined,
    choose: chooseFrom(env, d.model),
    recordMiss: (projectId) => d.misses.record(projectId, ROUTER_MISS, clock()),
    ...(d.log ? { log: d.log } : {}),
  };
  return (projectId, text, signal) => route(projectId, text, deps, signal);
}
