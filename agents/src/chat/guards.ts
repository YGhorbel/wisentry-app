import { TripWire } from "@mastra/core/agent";
import type { MastraModelConfig } from "@mastra/core/llm";
import { PromptInjectionDetector, UnicodeNormalizer, type Processor, type ProcessToolResultArgs } from "@mastra/core/processors";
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
    const rule = await this.check(text, args);
    if (rule) args.abort(rule, { metadata: { rule } });
    return undefined;
  }

  private async check(text: string, args: ProcessToolResultArgs<{ rule: ToolResultRule }>): Promise<ToolResultRule | null> {
    const inner = (reason?: string): never => {
      throw new TripWire((reason ?? "").startsWith(DETECTED_PREFIX) ? TOOL_RESULT_INJECTION : TOOL_RESULT_DETECTOR_UNAVAILABLE);
    };
    const message = {
      id: `tool-result-${args.toolCallId}`.slice(0, 120),
      role: "user" as const,
      createdAt: new Date(0),
      content: { format: 2 as const, parts: [{ type: "text" as const, text }] },
    };
    try {
      await this.detector.processInput({ messages: [message], abort: inner, requestContext: args.requestContext } as never);
      return null;
    } catch (err) {
      if (err instanceof TripWire && (err.message === TOOL_RESULT_INJECTION || err.message === TOOL_RESULT_DETECTOR_UNAVAILABLE)) {
        return err.message;
      }
      return TOOL_RESULT_DETECTOR_UNAVAILABLE;
    }
  }
}
