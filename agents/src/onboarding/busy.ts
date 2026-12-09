/**
 * The Guide's "the AI is busy" state (2026-11-19 founder bug). When every model in a chain fails (dead id, 503, timeout), the turn says so
 * and the page offers a retry, instead of asking a fixed template question as if the founder had been understood. The monthly spend
 * limit and a malformed answer (the model did reply) keep the template path: there, trying again would not help.
 */
export const BUSY_REPLY = "The AI is busy right now, so I could not answer that.";
/** Sent after the panel and chips of a busy turn; the page shows its retry notice. */
export const BUSY_PART = "data-guide-busy" as const;

/** An understanding error that means no model answered (anything but a reply in the wrong shape). */
export const isBusyCause = (cause: string): boolean => cause !== "bad_shape";

type Part = { type?: unknown; payload?: { text?: unknown; error?: unknown } } | null | undefined;

/**
 * The model's reply stream on its way to the step writer, minus its error parts: an error part reaching the writer fails the whole
 * workflow (the founder saw "could not finish that turn" and lost the panel). Text is reported as it passes so the caller knows
 * whether anything reached the founder; the first error is kept for the failure log.
 */
export function replyFilter(onText: (d: string) => void): { stream: TransformStream<unknown, unknown>; error: () => unknown } {
  let first: unknown;
  const stream = new TransformStream<unknown, unknown>({
    transform(chunk, c) {
      const p = chunk as Part;
      if (p?.type === "error") { first ??= p.payload?.error ?? new Error("reply stream error"); return; }
      if (p?.type === "text-delta" && typeof p.payload?.text === "string") onText(p.payload.text);
      c.enqueue(chunk);
    },
  });
  return { stream, error: () => first };
}
