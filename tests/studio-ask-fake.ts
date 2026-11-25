import { createUIMessageStream, createUIMessageStreamResponse, type UIMessageChunk } from "ai";
import { vi } from "vitest";
import { sampleSource } from "@/lib/dashboard/source/sample";
import type { DashboardSource } from "@/lib/dashboard/source/types";
import { handleAsk } from "@/server/studio/ask";

/** The browser sends Origin on a same-origin POST; the dev-session Origin rule needs it. Merges with any headers the caller set. */
export function sameOriginInit(init?: RequestInit): RequestInit {
  const headers = new Headers(init?.headers);
  headers.set("origin", "http://localhost");
  return { ...init, headers };
}

/**
 * A fetch fake that sends the browser's request straight into the real ask handler (dev env, sample source, no limiter, no network).
 * The caller must `vi.mock("server-only", () => ({}))` before importing this file.
 */
export function askFetch(source: DashboardSource = sampleSource) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) =>
    handleAsk(new Request(new URL(String(url), "http://localhost"), sameOriginInit(init)), {
      env: { DEPLOY_ENV: "development" },
      limiter: { hit: () => true },
      sourceFor: () => source,
    }),
  );
}

/** A fetch fake that answers with one fixed status and no stream. */
export const statusFetch = (status: number) => vi.fn(async () => new Response(JSON.stringify({ error: "x" }), { status }));

/** A fetch fake that streams fixed UI message chunks, as the ask route would, with `start` and `finish` around them. */
export function chunksFetch(chunks: UIMessageChunk[]) {
  return vi.fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
    createUIMessageStreamResponse({
      stream: createUIMessageStream({
        execute: ({ writer }) => {
          writer.write({ type: "start", messageId: `ask_${crypto.randomUUID()}` });
          for (const c of chunks) writer.write(c);
          writer.write({ type: "finish" });
        },
      }),
    }),
  );
}

/** One `visualise` call with a fixed input and output. */
export const visualiseFetch = (input: unknown, output: unknown) =>
  chunksFetch([
    { type: "tool-input-available", toolCallId: "vis_1", toolName: "visualise", input },
    { type: "tool-output-available", toolCallId: "vis_1", output },
  ]);
