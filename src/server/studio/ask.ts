import "server-only";
import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import type { DashboardSource } from "@/lib/dashboard/source/types";
import { AskSelectionSchema, type AskSelection } from "@/lib/studio/ask";
import { allowsWidget, type ClassView } from "@/lib/studio/classes";
import { INTENTS, matchIntent, type Intent } from "@/lib/studio/intents";
import { AskBodySchema, type VisualisePart } from "@/lib/studio/types";
import { visualise, type VisualiseResult } from "@/lib/studio/visualise";
import { missFor, type MissInput } from "@/server/agents/capability-miss";
import { createRateLimiter, type RateLimiter } from "@/server/agents/rate-limit";
import { requestSession } from "@/server/agents/request-session";
import type { Session } from "@/server/agents/session";
import { unauthenticated } from "@/server/auth/current-user";
import { clientIp, hashIp } from "@/server/waitlist/client-ip";

/**
 * The v0 ask route (H28, #158 D8.4 to D8.6). No model: the question goes through the keyword intent map, a showable widget goes
 * through `visualise()` with the session's project, and the answer is one `tool-visualise` part on a UI message stream.
 * Needs a session (requestSession: signed in, or the dev session in development without sign-in; 401 or 404 otherwise), its own limiter, zod at the boundary. Logs carry codes and ids only, never the question or the IP.
 */
export type AskDeps = {
  env: Record<string, string | undefined>;
  sourceFor: (env: Record<string, string | undefined>, session: Session) => DashboardSource;
  limiter?: RateLimiter;
  /** Founder chat step 3: counts an ask the chat could not answer (ids and enums only). Fire-and-forget: it never changes the reply. */
  recordMiss?: (session: Session, m: MissInput) => Promise<void>;
  /** C5: the project's class view, read only when the ask matched a widget. A throw, a rejection or null keeps today's answer. */
  classView?: (session: Session) => Promise<ClassView | null>;
};

const MAX_BODY = 4096;
const defaultLimiter = createRateLimiter({ max: 30, windowMs: 60_000 });
const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

async function readView(session: Session, d: AskDeps): Promise<ClassView | null> {
  if (!d.classView) return null;
  try {
    return await d.classView(session);
  } catch {
    return null; // a class view we cannot read never changes the reply
  }
}

async function answer(intent: Intent | null, view: ClassView | null, range: AskSelection["range"], session: Session, d: AskDeps): Promise<Pick<VisualisePart, "input" | "output">> {
  if (!intent) return { input: {}, output: { status: "error", code: "unknown_widget" } };
  // The class check wins over showability: a widget the project's class hides is not_in_class even when Studio cannot draw it.
  if (!allowsWidget(view, intent.widgetId)) return { input: {}, output: { status: "error", code: "not_in_class" } };
  const sel = AskSelectionSchema.safeParse(range === undefined ? { widgetId: intent.widgetId } : { widgetId: intent.widgetId, range });
  if (!sel.success) return { input: {}, output: { status: "error", code: "unsupported_widget" } };
  let output: VisualiseResult;
  try {
    output = await visualise(d.sourceFor(d.env, session), { projectId: session.projectId, ...sel.data });
  } catch (e) {
    console.error("studio ask: source failed:", e instanceof Error ? e.name : "unknown");
    output = { status: "error", code: "unavailable" };
  }
  return { input: sel.data, output };
}

export async function handleAsk(request: Request, d: AskDeps): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Not available" }, 404);
  const session = await requestSession(request, d.env);
  if (!session) return unauthenticated(d.env);
  if (!(d.limiter ?? defaultLimiter).hit(`${session.userId}:${hashIp(clientIp(request.headers), "studio-ask")}`)) {
    return json({ error: "Too many requests. Try again in a minute." }, 429);
  }
  const raw = await request.text().catch(() => "");
  let parsedJson: unknown = null;
  try { parsedJson = raw.length <= MAX_BODY ? JSON.parse(raw) : null; } catch { parsedJson = null; }
  const body = AskBodySchema.safeParse(parsedJson);
  if (!body.success) return json({ error: "Could not read that question." }, 400);

  const data = body.data;
  const intent = "text" in data ? matchIntent(data.text) : (INTENTS.find((i) => i.id === data.intentId) ?? null);
  const view = intent ? await readView(session, d) : null;
  const { input, output } = await answer(intent, view, body.data.range, session, d);
  const detail = output.status === "ok" ? output.item.widgetId : output.status === "empty" ? output.reason : output.code;
  console.info("studio ask:", output.status, intent?.id ?? "none", detail);
  if (d.recordMiss && output.status === "error" && (output.code === "unknown_widget" || output.code === "unsupported_widget" || output.code === "not_in_class")) {
    // The widget id comes from the server's own intent match, never the browser (AskBodySchema is strict and has no widgetId).
    const miss = missFor("text" in data ? data.text : null, output.code, output.code === "unknown_widget" ? undefined : intent?.widgetId);
    try { void d.recordMiss(session, miss).catch(() => {}); } catch { /* a miss is never worth failing the reply */ }
  }

  const toolCallId = `vis_${crypto.randomUUID()}`;
  const stream = createUIMessageStream({
    execute({ writer }) {
      writer.write({ type: "start", messageId: `ask_${crypto.randomUUID()}` });
      writer.write({ type: "tool-input-available", toolCallId, toolName: "visualise", input });
      writer.write({ type: "tool-output-available", toolCallId, output });
      writer.write({ type: "finish" });
    },
  });
  return createUIMessageStreamResponse({ stream, headers: { "cache-control": "no-store" } });
}
