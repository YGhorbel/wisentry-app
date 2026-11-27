import { parseJsonEventStream, readUIMessageStream, uiMessageChunkSchema, type UIMessage, type UIMessageChunk } from "ai";
import { VisualisePartSchema, type AskBody, type PanelItem, type VisualisePart } from "@/lib/studio/types";

/**
 * Browser side of the v0 ask route (H28). POSTs the question in the body (never a URL), reads the UI message stream back into one
 * message and checks its single part with `VisualisePartSchema`. Anything else (a bad status, a broken stream, a second part, a
 * stray field) is a failure state, never a guess. The tag `origin: "studio-ask"` is the first D8.6 rule: only this reader sets it.
 */
export const ASK_ROUTE = "/api/studio/ask";
export type AskedPart = { origin: "studio-ask"; part: VisualisePart };
export type AskFailure = "bad_input" | "rate_limited" | "unavailable" | "bad_data";
export type AskOutcome = { kind: "part"; asked: AskedPart } | { kind: "failed"; state: AskFailure };

const failedFor = (status: number): AskFailure => (status === 400 ? "bad_input" : status === 429 ? "rate_limited" : "unavailable");

export async function askStudio(body: AskBody, fetchFn: typeof fetch = fetch): Promise<AskOutcome> {
  let res: Response;
  try {
    res = await fetchFn(ASK_ROUTE, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    return { kind: "failed", state: "unavailable" };
  }
  if (!res.ok) return { kind: "failed", state: failedFor(res.status) };
  if (!res.body) return { kind: "failed", state: "bad_data" };
  try {
    const chunks = parseJsonEventStream({ stream: res.body, schema: uiMessageChunkSchema }).pipeThrough(
      new TransformStream<{ success: boolean; value?: unknown; error?: unknown }, UIMessageChunk>({
        transform(r, c) {
          if (!r.success) throw new Error("bad chunk");
          c.enqueue(r.value as UIMessageChunk);
        },
      }),
    );
    let last: UIMessage | undefined;
    for await (const m of readUIMessageStream({ stream: chunks })) last = m;
    if (!last || last.role !== "assistant" || last.parts.length !== 1) return { kind: "failed", state: "bad_data" };
    const part = VisualisePartSchema.safeParse(last.parts[0]);
    return part.success ? { kind: "part", asked: { origin: "studio-ask", part: part.data } } : { kind: "failed", state: "bad_data" };
  } catch {
    return { kind: "failed", state: "bad_data" };
  }
}

/** The only reply text (no agent prose, #158 D8.6): "Here is {title}.", keeping the SAMPLE label in front. */
export function replyFor(item: PanelItem): string {
  const title = item.title.replace(/^\[SAMPLE\]\s*/, "");
  const text = `Here is ${title.charAt(0).toLowerCase()}${title.slice(1)}.`;
  return item.sample ? `[SAMPLE] ${text}` : text;
}
