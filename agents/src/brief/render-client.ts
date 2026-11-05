import { z } from "zod";

/** Client for the separate `fetcher` service (headless browser). Never throws; failures are typed. */
export type RenderOutcome =
  | { ok: true; finalUrl: string; status: number; html: string; visibleText: string }
  | { ok: false; reason: string; status?: number };
export type Render = (url: string) => Promise<RenderOutcome>;
export type RenderClientConfig = { baseUrl: string; token: string; timeoutMs: number };

const Reply = z.union([
  z.object({ ok: z.literal(true), finalUrl: z.string(), status: z.number(), html: z.string().max(3_200_000), visibleText: z.string().max(210_000) }),
  z.object({ ok: z.literal(false), reason: z.string().max(40), status: z.number().optional() }),
]);

export function readRenderClientConfig(env: Record<string, string | undefined>): RenderClientConfig | null {
  const baseUrl = env.FETCHER_URL?.trim().replace(/\/+$/, "");
  const token = env.FETCHER_TOKEN?.trim();
  return baseUrl && token ? { baseUrl, token, timeoutMs: 75_000 } : null;
}

export function createRenderClient(cfg: RenderClientConfig, fetchFn: typeof fetch = fetch): Render {
  return async (url) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
    try {
      const res = await fetchFn(`${cfg.baseUrl}/render`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${cfg.token}` },
        body: JSON.stringify({ url }),
        signal: ctrl.signal,
      });
      const parsed = Reply.safeParse(await res.json().catch(() => null));
      if (parsed.success) return parsed.data;
      // Status only, never the body: an unauthorized or misconfigured fetcher should be visible without leaking content.
      console.warn(JSON.stringify({ level: "warn", step: "render", httpStatus: res.status }));
      return { ok: false, reason: "render_failed" };
    } catch {
      return { ok: false, reason: ctrl.signal.aborted ? "timeout" : "render_failed" };
    } finally {
      clearTimeout(timer);
    }
  };
}
