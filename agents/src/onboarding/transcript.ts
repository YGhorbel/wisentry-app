import { Memory } from "@mastra/memory";
import type { Turn } from "./prompts";

/** Chat history for display and resume. Prompts take only the last few turns; the stored thread keeps about six for continuity. */
export interface Transcript {
  append(threadId: string, resourceId: string, role: Turn["role"], text: string): Promise<void>;
  recent(threadId: string, resourceId: string, n: number): Promise<Turn[]>;
}

export function memoryTranscript(): Transcript {
  const m = new Map<string, Turn[]>();
  return {
    async append(t, r, role, text) { const k = `${r}:${t}`; m.set(k, [...(m.get(k) ?? []), { role, text }]); },
    async recent(t, r, n) { return (m.get(`${r}:${t}`) ?? []).slice(-n); },
  };
}

/** Mastra Memory-backed transcript. The thread is created on first write; the resource is the signed-in user. */
export function mastraTranscript(memory: Memory): Transcript {
  return {
    async append(threadId, resourceId, role, text) {
      if (!(await memory.getThreadById({ threadId, resourceId }))) await memory.createThread({ threadId, resourceId, title: "Onboarding" });
      await memory.saveMessages({ messages: [{ id: crypto.randomUUID(), threadId, resourceId, role, createdAt: new Date(), content: { format: 2, parts: [{ type: "text", text }] } }] });
    },
    async recent(threadId, resourceId, n) {
      if (!(await memory.getThreadById({ threadId, resourceId }))) return [];
      const r = await memory.recall({ threadId, resourceId, perPage: n, page: 0, orderBy: { field: "createdAt", direction: "DESC" }, includeTotal: false } as never);
      return r.messages.slice().reverse().flatMap((m) => {
        const text = (m.content.parts ?? []).map((p) => (p.type === "text" ? p.text : "")).join("");
        return text && (m.role === "user" || m.role === "assistant") ? [{ role: m.role, text }] : [];
      });
    },
  };
}
