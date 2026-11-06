import { Memory } from "@mastra/memory";
import type pg from "pg";
import { modelFor } from "../models";
import type { Workflow } from "@mastra/core/workflows";
import { createBriefService, pgBriefStore, type BriefService } from "../brief/service";
import type { BriefFromSiteResult } from "../brief/workflow";
import { createInferAgent, createRespondAgent, createUnderstandAgent, makeInfer, makeRespond, makeUnderstand } from "./agents";
import { pgOnboardingStore } from "./store";
import { mastraTranscript } from "./transcript";
import type { TurnDeps } from "./turn";

/** Runs briefFromSite and reports each finished step, so the chat can show honest progress while the page is read. */
export function siteReader(workflow: Workflow<never, never, never, never, never, never, never>): TurnDeps["readSite"] {
  return async (projectId, url, onStep) => {
    const run = await workflow.createRun();
    const stream = run.stream({ inputData: { projectId, url } } as never) as unknown as { fullStream: AsyncIterable<{ type: string; payload?: { id?: string } }>; result: Promise<{ status: string; result?: unknown }> };
    for await (const ev of stream.fullStream) if (ev.type === "workflow-step-result" && ev.payload?.id) onStep?.(ev.payload.id);
    const res = await stream.result;
    if (res.status !== "success") throw new Error(`briefFromSite ${res.status}`);
    return res.result as BriefFromSiteResult;
  };
}

export type OnboardingAgents = { understandPlain: ReturnType<typeof createUnderstandAgent>; understandGuarded: ReturnType<typeof createUnderstandAgent>; respond: ReturnType<typeof createRespondAgent>; infer: ReturnType<typeof createInferAgent> };

export function createOnboardingAgents(env: Record<string, string | undefined> = process.env): OnboardingAgents {
  const cheap = modelFor("cheap", env);
  const detector = modelFor("judge", env);
  return {
    understandPlain: createUnderstandAgent(cheap),
    understandGuarded: createUnderstandAgent(cheap, { guarded: { detectorModel: detector } }),
    respond: createRespondAgent(cheap),
    infer: createInferAgent(cheap),
  };
}

/** Production wiring: Postgres stores, Mastra Memory for the transcript, hosted cheap-tier models. */
export function createRealOnboardingDeps(opts: { pool: pg.Pool; memory: Memory; agents: OnboardingAgents; readSite: TurnDeps["readSite"]; briefs?: BriefService; guardPolicy?: TurnDeps["guardPolicy"] }): TurnDeps {
  const { agents } = opts;
  return {
    briefs: opts.briefs ?? createBriefService(pgBriefStore(opts.pool)),
    store: pgOnboardingStore(opts.pool),
    transcript: mastraTranscript(opts.memory),
    readSite: opts.readSite,
    understand: { plain: makeUnderstand(agents.understandPlain), guarded: makeUnderstand(agents.understandGuarded) },
    respond: makeRespond(agents.respond),
    infer: makeInfer(agents.infer),
    guardPolicy: opts.guardPolicy ?? "conditional",
  };
}
