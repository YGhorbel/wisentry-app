import { registerApiRoute } from "@mastra/core/server";
import { toAISdkStream } from "@mastra/ai-sdk";
import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import { z } from "zod";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import { PATCH_FIELDS, TurnInputSchema, type PatchField } from "./schema";
import { StaleRecordError } from "./store";
import { editBrief, loadState, type TurnDeps } from "./turn";
import type { OnboardingTurnWorkflow } from "./workflow";

const MAX_BODY_BYTES = 8 * 1024;
const EditSchema = z.object({ edit: z.object({ field: z.enum(PATCH_FIELDS as unknown as [PatchField, ...PatchField[]]), value: z.union([z.string().trim().min(1).max(500), z.array(z.string().trim().min(1).max(120)).max(30)]) }).strict() }).strict();

/** One turn at a time per project in this process. Across processes the record's revision check is the backstop. */
const busy = new Set<string>();
export class TurnBusyError extends Error { constructor() { super("turn in progress"); this.name = "TurnBusyError"; } }
export async function withProjectLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  if (busy.has(projectId)) throw new TurnBusyError();
  busy.add(projectId);
  try { return await fn(); } finally { busy.delete(projectId); }
}

/** Reads at most MAX_BODY_BYTES (bytes, not characters) and stops reading beyond that, even for a chunked body. */
async function readJson(req: Request): Promise<unknown | null> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES || !req.body) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
    if (done || !value) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) { void reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  if (size === 0) return null;
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return null; }
}

const GENERIC_STREAM_ERROR = "The Guide could not finish that turn. Try again.";

/** A turn whose workflow did not succeed. `code` names the status and the step (`failed:prepare`), `cause` is that step's error. */
export class TurnFailedError extends Error {
  readonly code: string;
  constructor(result: { status: string; error?: unknown; steps?: Record<string, { status?: string; error?: unknown }> }) {
    const failed = Object.entries(result.steps ?? {}).find(([, s]) => s?.status === "failed");
    super(`onboardingTurn ${result.status}`, { cause: failed?.[1].error ?? result.error });
    this.name = "TurnFailedError";
    this.code = `${result.status}:${failed?.[0] ?? "none"}`.slice(0, 40);
  }
}

type TurnResultLike = { status: string; steps?: Record<string, { status?: string }> };
const TURN_STEPS = ["prepare", "complete"] as const;
/**
 * A turn is done when the run succeeded, or when it was cancelled after both steps had already succeeded: the record, transcript
 * and reply are all written by then, so a late abort (seen in A9 on a fast template turn) must not turn it into a failure.
 */
export function turnDone(result: TurnResultLike): boolean {
  if (result.status === "success") return true;
  return result.status === "canceled" && TURN_STEPS.every((s) => result.steps?.[s]?.status === "success");
}

/**
 * Routes for the Onboarding Guide. Identity (user and project) is trusted only from the gateway: bearer token plus
 * `x-wisentry-user` and `x-wisentry-project`. The body never carries identity or thread ids.
 */
export function createOnboardingRoutes(deps: TurnDeps, internalToken: string, workflow: OnboardingTurnWorkflow) {
  const identity = (c: { req: { header(n: string): string | undefined } }) =>
    resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), internalToken);

  return [
    registerApiRoute("/onboarding/turn", {
      method: "POST",
      handler: async (c) => {
        const id = identity(c);
        if (!id) return c.json({ error: "Forbidden" }, 403);
        const body = await readJson(c.req.raw);
        const parsed = TurnInputSchema.safeParse(body);
        if (!parsed.success) return c.json({ error: "Invalid request" }, 400);
        // Take the lock before the stream exists, so a racing request gets a clean 409 and the lock is held until the body is done.
        if (busy.has(id.projectId)) return c.json({ error: "A turn is already running" }, 409);
        busy.add(id.projectId);
        const signal = c.req.raw.signal;
        const stream = createUIMessageStream({
          onError: (e) => { logFailure("onboarding.turn", e, { detail: true }); return GENERIC_STREAM_ERROR; },
          execute: async ({ writer }) => {
            let gone: (() => void) | undefined;
            try {
              const run = await workflow.createRun();
              const out = run.stream({ inputData: { ctx: id, input: parsed.data } });
              // The founder closed the tab: stop the turn (and with it the model calls it started) instead of finishing it unseen.
              gone = () => void run.cancel().catch((e) => logFailure("onboarding.cancel", e));
              if (signal.aborted) gone(); else signal.addEventListener("abort", gone, { once: true });
              for await (const part of toAISdkStream(out as never, { from: "workflow", version: "v7" })) {
                // Workflow bookkeeping parts carry step inputs and outputs (Brief, record counters); the browser gets only text and our data parts.
                if (/^data-workflow/.test((part as { type?: string }).type ?? "")) continue;
                await writer.write(part as never);
              }
              signal.removeEventListener("abort", gone); // the turn is streamed: an abort from here on has nothing left to stop
              const result = await out.result;
              if (!turnDone(result as never)) throw new TurnFailedError(result as never);
            } finally {
              if (gone) signal.removeEventListener("abort", gone);
              busy.delete(id.projectId);
            }
          },
        });
        return createUIMessageStreamResponse({ stream });
      },
    }),
    registerApiRoute("/onboarding/state", {
      method: "GET",
      handler: async (c) => {
        const id = identity(c);
        if (!id) return c.json({ error: "Forbidden" }, 403);
        try {
          return c.json(await loadState(deps, id));
        } catch (e) {
          logFailure("onboarding.state", e);
          return c.json({ error: "Unavailable" }, 503);
        }
      },
    }),
    registerApiRoute("/onboarding/edit", {
      method: "POST",
      handler: async (c) => {
        const id = identity(c);
        if (!id) return c.json({ error: "Forbidden" }, 403);
        const parsed = EditSchema.safeParse(await readJson(c.req.raw));
        if (!parsed.success) return c.json({ error: "Invalid request" }, 400);
        try {
          return c.json({ panel: await withProjectLock(id.projectId, () => editBrief(deps, id, parsed.data.edit)) });
        } catch (e) {
          if (e instanceof TurnBusyError || e instanceof StaleRecordError) return c.json({ error: "A turn is already running" }, 409);
          logFailure("onboarding.edit", e);
          return c.json({ error: "Unavailable" }, 503);
        }
      },
    }),
  ];
}
