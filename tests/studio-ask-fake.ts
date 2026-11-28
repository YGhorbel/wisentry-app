import { vi } from "vitest";
import { sampleSource } from "@/lib/dashboard/source/sample";
import type { DashboardSource } from "@/lib/dashboard/source/types";
import { handleAsk } from "@/server/studio/ask";

/**
 * A fetch fake that sends the browser's request straight into the real ask handler (dev env, sample source, no limiter, no network).
 * The caller must `vi.mock("server-only", () => ({}))` before importing this file.
 */
export function askFetch(source: DashboardSource = sampleSource) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) =>
    handleAsk(new Request(new URL(String(url), "http://localhost"), init), {
      env: { DEPLOY_ENV: "development" },
      limiter: { hit: () => true },
      sourceFor: () => source,
    }),
  );
}

/** A fetch fake that answers with one fixed status and no stream. */
export const statusFetch = (status: number) => vi.fn(async () => new Response(JSON.stringify({ error: "x" }), { status }));
