"use server";

import { updateTag } from "next/cache";
import { createRateLimiter } from "@/server/agents/rate-limit";
import { pageRequest } from "@/server/dashboard/page-request";
import { resolveSession } from "@/server/dashboard/source";
import { runAction, type ActionInput, type ActionResult } from "@/server/dashboard/settings-core";

/**
 * Server Actions for the settings forms (wiring into the forms is the UI owner's). Each one checks the session, rate-limits (20 a minute),
 * writes through the agents server and expires the project's cached dashboard data. A browser never names a project.
 */
const limiter = createRateLimiter({ max: 20, windowMs: 60_000 });
const run = (input: ActionInput): Promise<ActionResult> =>
  runAction({ env: process.env, getSession: async () => resolveSession(process.env, await pageRequest("POST")), limiter, invalidate: (tag) => updateTag(tag) }, input);

type Patch = Extract<ActionInput, { type: "settings" }>["patch"];
export async function updateVisSettings(patch: Patch): Promise<ActionResult> {
  return run({ type: "settings", patch });
}
export async function saveEntity(input: Omit<Extract<ActionInput, { type: "saveEntity" }>, "type">): Promise<ActionResult> {
  return run({ type: "saveEntity", ...input });
}
export async function removeEntity(id: string): Promise<ActionResult> {
  return run({ type: "removeEntity", id });
}
export async function savePrompt(input: Omit<Extract<ActionInput, { type: "savePrompt" }>, "type">): Promise<ActionResult> {
  return run({ type: "savePrompt", ...input });
}
export async function setPromptEnabled(id: string, enabled: boolean): Promise<ActionResult> {
  return run({ type: "setPrompt", id, enabled });
}
export async function addPageWatch(entityId: string, url: string): Promise<ActionResult> {
  return run({ type: "addWatch", entityId, url });
}
export async function removePageWatch(id: string): Promise<ActionResult> {
  return run({ type: "removeWatch", id });
}
