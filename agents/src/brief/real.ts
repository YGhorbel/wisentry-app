import pg from "pg";
import { modelFor } from "../models";
import type { SpendDeps } from "../spend/project-budget";
import { pgPageCache } from "./cache";
import { createExtractorAgent, makeExtract } from "./agents/extractor";
import { createSuggesterAgent, makeSuggest } from "./agents/suggester";
import { fetchPage } from "./fetch";
import { createRenderClient, readRenderClientConfig } from "./render-client";
import { createBriefService, pgBriefStore } from "./service";
import { bypassCache } from "../profile";
import { dnsLookup, nodeTransport, USER_AGENT } from "./transport";
import type { BriefDeps } from "./workflow";

/** Production wiring: real HTTP, Postgres stores, hosted models. */
export function createRealBriefDeps(opts: { pool: pg.Pool; env?: Record<string, string | undefined>; spend?: SpendDeps }): BriefDeps & { agents: { extractor: ReturnType<typeof createExtractorAgent>; suggester: ReturnType<typeof createSuggesterAgent> } } {
  const env = opts.env ?? process.env;
  const models = { extractor: modelFor("mid", env), detector: modelFor("judge", env), suggester: modelFor("cheap", env) };
  const extractor = createExtractorAgent(models.extractor, models.detector);
  const suggester = createSuggesterAgent(models.suggester);
  return {
    render: (() => { const c = readRenderClientConfig(env); return c ? createRenderClient(c) : undefined; })(),
    fetchPage: (url) => fetchPage(url, { lookup: dnsLookup, transport: nodeTransport, userAgent: USER_AGENT }),
    cache: bypassCache ? { ...pgPageCache(opts.pool), get: async () => null } : pgPageCache(opts.pool), // profiling only: cold reads, writes still happen
    extract: makeExtract(extractor),
    suggest: makeSuggest(suggester),
    service: createBriefService(pgBriefStore(opts.pool)),
    now: () => new Date(),
    models,
    ...(opts.spend ? { spend: opts.spend } : {}),
    agents: { extractor, suggester },
  };
}
