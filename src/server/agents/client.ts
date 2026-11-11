/** Calls the Mastra server. Next never calls a model; this is the only hop (01-architecture.md 6.1). */
export type AgentsClientConfig = { baseUrl: string; token: string; timeoutMs: number };

export function readAgentsClientConfig(env: Record<string, string | undefined>): AgentsClientConfig | null {
  const baseUrl = env.AGENTS_URL?.trim().replace(/\/+$/, "");
  const token = env.MASTRA_INTERNAL_TOKEN?.trim();
  if (!baseUrl || !token) return null;
  return { baseUrl, token, timeoutMs: 60_000 };
}

export async function callHello(
  cfg: AgentsClientConfig,
  input: { userId: string; threadId: string; message: string },
  fetchFn: typeof fetch = fetch,
): Promise<{ text: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
  try {
    const res = await fetchFn(`${cfg.baseUrl}/api/agents/hello/generate`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${cfg.token}`,
        "x-wisentry-user": input.userId,
      },
      body: JSON.stringify({ messages: input.message, memory: { thread: input.threadId } }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`Agents server returned ${res.status}`);
    const data = (await res.json().catch(() => {
      throw new Error("Agents server returned invalid JSON");
    })) as { text?: unknown };
    if (typeof data.text !== "string") throw new Error("Agents server returned no text");
    return { text: data.text };
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw new Error("Agents server timed out");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
