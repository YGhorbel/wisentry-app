import { z } from "zod";
import { callHello, type AgentsClientConfig } from "./client";
import { getCurrentUser, unauthenticated } from "../auth/current-user";

const Body = z.object({
  message: z.string().trim().min(1).max(2000),
  threadId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
});

export type HelloDeps = {
  env: Record<string, string | undefined>;
  config: AgentsClientConfig | null;
  fetchFn?: typeof fetch;
};

const json = (body: unknown, status: number) => Response.json(body, { status });

/** Logs only a short reason: never the message text, the thread, or the user. */
export async function handleHello(request: Request, { env, config, fetchFn }: HelloDeps): Promise<Response> {
  // D3b: the signed-in founder (Cognito or magic link), or the fixed dev session only in development without sign-in.
  const session = await getCurrentUser(request, env);
  if (!session) return unauthenticated(env);
  if (!config) return json({ error: "Agents server is not configured" }, 503);

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json({ error: "Invalid request" }, 400);
  }
  const parsed = Body.safeParse(raw);
  if (!parsed.success) return json({ error: "Invalid request" }, 400);

  const threadId = parsed.data.threadId ?? crypto.randomUUID();
  try {
    const { text } = await callHello(config, { userId: session.userId, threadId, message: parsed.data.message }, fetchFn);
    return json({ text, threadId }, 200);
  } catch (e) {
    console.error("agents gateway failed:", e instanceof Error ? e.name : "unknown");
    return json({ error: "The agent could not answer. Try again." }, 502);
  }
}
