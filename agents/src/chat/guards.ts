import { TripWire } from "@mastra/core/agent";
import type { MastraModelConfig } from "@mastra/core/llm";
import { PromptInjectionDetector, UnicodeNormalizer, type Processor, type ProcessToolResultArgs } from "@mastra/core/processors";
import type { RequestContext } from "@mastra/core/request-context";
import { resolveModel } from "../bedrock-model";
import { TOOL_DATA_MAX_CHARS, neutraliseData } from "./tool-data";

/**
 * Founder chat step 8a guards. The same detector setup as the guarded onboarding agent: fail closed (`strict`), block, check
 * only the newest message. A detector that cannot run stops the turn; it never lets the text through unchecked.
 */
export const CHAT_DETECTOR_OPTIONS = {
  threshold: 0.7,
  strategy: "block",
  errorStrategy: "strict",
  lastMessageOnly: true,
  detectionTypes: ["injection", "jailbreak", "system-override"],
} as const;

/** Fixed tripwire reasons for a tool result. Neither carries the result text or the detector's own reason. */
export const TOOL_RESULT_INJECTION = "tool_result_injection" as const;
export const TOOL_RESULT_DETECTOR_UNAVAILABLE = "tool_result_detector_unavailable" as const;
export type ToolResultRule = typeof TOOL_RESULT_INJECTION | typeof TOOL_RESULT_DETECTOR_UNAVAILABLE;

export type ChatGuardDeps = { detectorModel: MastraModelConfig };

function detector(model: MastraModelConfig): PromptInjectionDetector {
  return new PromptInjectionDetector({
    model: resolveModel(model),
    ...CHAT_DETECTOR_OPTIONS,
    detectionTypes: [...CHAT_DETECTOR_OPTIONS.detectionTypes],
    structuredOutputOptions: { jsonPromptInjection: true } as never,
  });
}

/** Input processors for the founder's message: fold Unicode and strip control characters, then the strict detector. */
export function chatInputProcessors(deps: ChatGuardDeps): Processor[] {
  return [new UnicodeNormalizer({ stripControlChars: true, collapseWhitespace: true }), detector(deps.detectorModel)];
}

/** The detector's own block message starts with this; anything else it aborts with is a failure to run. */
const DETECTED_PREFIX = "Prompt injection detected.";

function resultText(result: unknown): string {
  if (result == null || result === "") return "";
  let text: string;
  try {
    text = typeof result === "string" ? result : (JSON.stringify(result) ?? "");
  } catch {
    return "";
  }
  return neutraliseData(text).slice(0, TOOL_DATA_MAX_CHARS);
}

/** What a strict scan of one data text found. Fixed words only: never the text, never the detector's own reason. */
export type ScanVerdict = "clean" | "injection" | "unavailable";
const VERDICT_TAG = "chat-data-scan:";

/**
 * Runs the strict detector on one already-neutralised data text, sent as a single synthetic message. A flag is "injection";
 * a detector failure, a missing verdict or any other error is "unavailable". Both stop the turn: nothing passes unchecked.
 */
export async function scanDataText(det: PromptInjectionDetector, text: string, id: string, requestContext?: RequestContext): Promise<ScanVerdict> {
  if (!text.trim()) return "clean";
  const inner = (reason?: string): never => {
    throw new TripWire(`${VERDICT_TAG}${(reason ?? "").startsWith(DETECTED_PREFIX) ? "injection" : "unavailable"}`);
  };
  const message = {
    id: id.slice(0, 120),
    role: "user" as const,
    createdAt: new Date(0),
    content: { format: 2 as const, parts: [{ type: "text" as const, text }] },
  };
  try {
    await det.processInput({ messages: [message], abort: inner, requestContext } as never);
    return "clean";
  } catch (err) {
    return err instanceof TripWire && err.message === `${VERDICT_TAG}injection` ? "injection" : "unavailable";
  }
}

/** The strict page-text scan the turn runs before the model sees any page: neutralised and capped first, like a tool result. */
export function createPageScan(deps: ChatGuardDeps): { detector: PromptInjectionDetector; scan: (page: string, rc?: RequestContext) => Promise<ScanVerdict> } {
  const det = detector(deps.detectorModel);
  return { detector: det, scan: (page, rc) => scanDataText(det, resultText(page), "page-data", rc) };
}

/**
 * Scans each tool result with the same strict detector before it enters the model's history. The text is neutralised the way
 * the model will see it, sent as one synthetic message, and a flag or a detector failure aborts the turn with a fixed reason.
 * The tool result text never reaches the reason, the metadata or a log.
 */
export class ToolResultInjectionScan implements Processor<"chat-tool-result-scan", { rule: ToolResultRule }> {
  readonly id = "chat-tool-result-scan" as const;
  readonly name = "Chat tool result injection scan";
  private readonly detector: PromptInjectionDetector;

  constructor(deps: ChatGuardDeps) {
    this.detector = detector(deps.detectorModel);
  }

  async processToolResult(args: ProcessToolResultArgs<{ rule: ToolResultRule }>): Promise<undefined> {
    const text = resultText(args.result);
    if (!text.trim()) return undefined;
    const verdict = await scanDataText(this.detector, text, `tool-result-${args.toolCallId}`, args.requestContext);
    if (verdict === "clean") return undefined;
    const rule: ToolResultRule = verdict === "injection" ? TOOL_RESULT_INJECTION : TOOL_RESULT_DETECTOR_UNAVAILABLE;
    args.abort(rule, { metadata: { rule } });
    return undefined;
  }
}
