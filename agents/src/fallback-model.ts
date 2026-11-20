import type { MastraModelConfig } from "@mastra/core/llm";

/**
 * A language model that tries an ordered chain. It moves to the next member only on rate limits (429), server errors (5xx) and timeouts;
 * a 400, a validation error or any content error is thrown at once, because another model would not fix it and would hide the bug.
 * Only the start of a call is covered: an error in the middle of a stream is not retried.
 * Logs carry the provider, the model and the error class, never a prompt, a message or a key.
 */
type Call = (options: unknown) => Promise<unknown>;
type Member = { id: string; model: { doGenerate: Call; doStream: Call } };
export type FallbackEvent = { provider: string; model: string; errorClass: ErrorClass };
export type ErrorClass = "rate_limit" | "server_error" | "timeout" | "other";

const statusOf = (e: unknown): number | undefined => {
  const o = e as { statusCode?: unknown; status?: unknown; response?: { status?: unknown } } | null;
  const s = o?.statusCode ?? o?.status ?? o?.response?.status;
  return typeof s === "number" ? s : undefined;
};

export function classifyError(e: unknown): ErrorClass {
  const s = statusOf(e);
  if (s === 429) return "rate_limit";
  if (s !== undefined && s >= 500 && s <= 599) return "server_error";
  const o = e as { name?: unknown; code?: unknown; message?: unknown } | null;
  const code = String(o?.code ?? "");
  if (o?.name === "TimeoutError" || ["ETIMEDOUT", "ECONNRESET", "ECONNABORTED", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT"].includes(code)) return "timeout";
  if (s === undefined && /timed? ?out/i.test(String(o?.message ?? ""))) return "timeout";
  return "other";
}

export const isFallbackError = (e: unknown): boolean => classifyError(e) !== "other";

const defaultLog = (e: FallbackEvent): void => { console.warn(JSON.stringify({ msg: "model fallback", ...e })); };

export function createFallbackModel(members: Array<{ id: string; model: Member["model"] }>, log: (e: FallbackEvent) => void = defaultLog): MastraModelConfig {
  if (members.length === 0) throw new Error("A fallback chain needs at least one model");
  const run = async (method: "doGenerate" | "doStream", options: unknown): Promise<unknown> => {
    let last: unknown;
    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      try {
        return await m.model[method](options);
      } catch (e) {
        const errorClass = classifyError(e);
        if (errorClass === "other") throw e;
        const slash = m.id.indexOf("/");
        log({ provider: slash < 0 ? m.id : m.id.slice(0, slash), model: slash < 0 ? "" : m.id.slice(slash + 1), errorClass });
        last = e;
      }
    }
    throw last;
  };
  const first = members[0].model as unknown as Record<string, unknown>;
  // Metadata comes from the head of the chain; the call methods walk the chain.
  return {
    specificationVersion: first.specificationVersion ?? "v2",
    provider: first.provider ?? "free-chain",
    modelId: members.map((m) => m.id).join(">"),
    supportedUrls: first.supportedUrls ?? {},
    defaultObjectGenerationMode: first.defaultObjectGenerationMode ?? "json",
    supportsStructuredOutputs: first.supportsStructuredOutputs ?? true,
    doGenerate: (o: unknown) => run("doGenerate", o),
    doStream: (o: unknown) => run("doStream", o),
  } as unknown as MastraModelConfig;
}
