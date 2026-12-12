import { describe, expect, it } from "vitest";
import { Mastra } from "@mastra/core/mastra";
import { readUIMessageStream, type UIMessage, type UIMessageChunk } from "ai";
import { createOnboardingRoutes } from "../src/onboarding/routes";
import { createOnboardingTurnWorkflow } from "../src/onboarding/workflow";
import type { TurnDeps } from "../src/onboarding/turn";
import { CTX, makeDeps } from "./helpers/onboarding-fakes";

/**
 * A9 step 3 (#245): a fixed-text reply went out as a bare `text-delta`, with no `text-start` / `text-end`. The AI SDK client
 * rejects that orphan delta and drops the stream, so the browser said "The Guide could not answer". Every reply path must give the
 * browser a well-formed text part, so these tests read the turn the way the page does: with the AI SDK's UI message stream reader.
 */
const token = "t".repeat(32);
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": CTX.userId, "x-wisentry-project": CTX.projectId };

function ctx(body: unknown) {
  const h = new Headers(good);
  const raw = new Request("http://agents/x", { method: "POST", headers: h, body: JSON.stringify(body) });
  return { req: { header: (n: string) => h.get(n) ?? undefined, raw }, json: (b: unknown, status = 200) => Response.json(b, { status }) };
}

async function turnChunks(deps: TurnDeps, body: unknown): Promise<UIMessageChunk[]> {
  const wf = createOnboardingTurnWorkflow(deps);
  new Mastra({ workflows: { onboardingTurn: wf } });
  const routes = createOnboardingRoutes(deps, token, wf) as unknown as Route[];
  const res = await routes.find((r) => r.path === "/onboarding/turn")!.handler(ctx(body));
  expect(res.status).toBe(200);
  const lines = (await res.text()).split("\n").filter((l) => l.startsWith("data: ") && l !== "data: [DONE]");
  return lines.map((l) => JSON.parse(l.slice(6)) as UIMessageChunk);
}

/** What the page ends up with: the last message state, and any error the reader raised (an orphan delta is one). */
async function readAsBrowser(chunks: UIMessageChunk[]): Promise<{ message?: UIMessage; errors: unknown[] }> {
  const errors: unknown[] = [];
  const stream = new ReadableStream<UIMessageChunk>({ start(c) { for (const ch of chunks) c.enqueue(ch); c.close(); } });
  let message: UIMessage | undefined;
  try {
    for await (const m of readUIMessageStream({ stream, terminateOnError: true, onError: (e) => errors.push(e) })) message = m;
  } catch (e) { errors.push(e); }
  return { message, errors };
}

/** Each text id opens with `text-start`, carries its deltas, then closes with `text-end`, in that order. */
function textPartsWellFormed(chunks: UIMessageChunk[]): string[] {
  const problems: string[] = [];
  const open = new Set<string>();
  const closed = new Set<string>();
  for (const c of chunks) {
    if (c.type === "text-start") { if (open.has(c.id)) problems.push(`start twice: ${c.id}`); open.add(c.id); }
    else if (c.type === "text-delta") { if (!open.has(c.id)) problems.push(`orphan delta: ${c.id}`); }
    else if (c.type === "text-end") { if (!open.has(c.id)) problems.push(`orphan end: ${c.id}`); open.delete(c.id); closed.add(c.id); }
  }
  for (const id of open) problems.push(`never ended: ${id}`);
  if (closed.size === 0) problems.push("no text part");
  return problems;
}

const replyText = (m?: UIMessage) => (m?.parts ?? []).filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join("");

const templateDeps = () => { const { deps } = makeDeps(); return { ...deps, respond: null } satisfies TurnDeps; };

describe("turn stream text parts, as the AI SDK client reads them (#245)", () => {
  const cases: [string, () => TurnDeps, unknown, RegExp][] = [
    ["a fixed template reply (no model words it)", templateDeps, { message: "A sleep tracker for night-shift nurses" }, /\?/],
    ["a field edit that asks the class question", templateDeps, { edit: { field: "objective", value: "audience discovery" } }, /\S/],
    ["the busy reply when no model understood", () => makeDeps({ understandFails: true }).deps, { message: "A sleep tracker" }, /The AI is busy/],
    ["the busy reply when the reply call throws", () => makeDeps({ respondFails: true }).deps, { message: "A sleep tracker" }, /The AI is busy/],
    ["the busy reply when the reply stream is only an error", () => makeDeps({ respondErrorChunk: true }).deps, { message: "A sleep tracker" }, /The AI is busy/],
    ["a model-worded reply", () => makeDeps().deps, { message: "A sleep tracker" }, /Guide says/],
  ];

  it.each(cases)("%s: every text-delta sits inside a text-start / text-end with the same id", async (_n, deps, body) => {
    expect(textPartsWellFormed(await turnChunks(deps(), body))).toEqual([]);
  });

  it.each(cases)("%s: the reader accepts the stream and shows the reply", async (_n, deps, body, want) => {
    const { message, errors } = await readAsBrowser(await turnChunks(deps(), body));
    expect(errors.map(String)).toEqual([]);
    expect(replyText(message)).toMatch(want);
    expect(message?.parts.some((p) => p.type === "data-brief")).toBe(true);
  });
});
