import { Memory } from "@mastra/memory";
import type { MemoryConfig } from "@mastra/core/memory";
import type { MastraCompositeStore } from "@mastra/core/storage";
import { z } from "zod";
import { CHAT_THREAD } from "./thread";

/**
 * Founder chat memory (founder chat step 9): the thread's own history, nothing else.
 * - History is bounded by tokens (`messageHistory`), not by message count: `lastMessages` is deprecated
 *   and counts tool calls too. The budget covers the system prompt, the history and the current turn;
 *   the oldest history goes first, and trimmed messages stay in storage.
 * - No `readOnly` (it stops saves, so history would not carry), no working memory (it would let a free
 *   model write founder text into every later prompt), no semantic recall, no observational memory,
 *   no generated title (the title stays `New Thread <date>`, no model call).
 */

/** Conservative default: the planner's free chain has tight tokens-per-minute limits. Re-measure in step 10. */
export const CHAT_HISTORY_MAX_TOKENS = 3000;

/** Bounds for a configured budget: below 256 a turn barely fits, above 16000 no free model fits. */
export const ChatHistoryMaxTokens = z.number().int().min(256).max(16_000);

export function chatMemoryOptions(maxTokens: number = CHAT_HISTORY_MAX_TOKENS) {
  return {
    messageHistory: { maxTokens: ChatHistoryMaxTokens.parse(maxTokens) },
    semanticRecall: false,
    workingMemory: { enabled: false },
    generateTitle: false,
  } satisfies MemoryConfig;
}

export const CHAT_MEMORY_OPTIONS = chatMemoryOptions();

export function createChatMemory(storage: MastraCompositeStore, opts: { maxTokens?: number } = {}): Memory {
  return new Memory({ storage, options: chatMemoryOptions(opts.maxTokens) });
}

const Id = z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/);
const Who = z.strictObject({ projectId: Id, userId: Id });

/** Per-call memory option. Both ids come from the trusted session and project, never the request body. */
export function chatMemoryFor(who: { projectId: string; userId: string }): { thread: string; resource: string } {
  const { projectId, userId } = Who.parse(who);
  return { thread: CHAT_THREAD(projectId), resource: userId };
}
