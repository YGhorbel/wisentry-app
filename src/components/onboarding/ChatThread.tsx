"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { COPY } from "./copy";

export type Bubble = { id: string; role: "user" | "assistant"; text: string };

/** Messages render as plain text nodes (whitespace kept). Nothing here parses markup or markdown. */
export function ChatThread({ messages, busy }: { messages: Bubble[]; busy: boolean }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    end.current?.scrollIntoView?.({ block: "end", behavior: reduce ? "auto" : "smooth" });
  }, [messages, busy]);
  return (
    <div role="log" aria-live="polite" aria-busy={busy} aria-label="Conversation" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-1 py-2">
      {messages.length === 0 ? <p className="text-sm text-muted-foreground">{COPY.emptyThread}</p> : null}
      {messages.map((m) => (
        <div key={m.id} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
          <p
            data-role={m.role}
            className={cn(
              "m-0 max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed [overflow-wrap:anywhere]",
              m.role === "user" ? "bg-azure text-white" : "bg-secondary text-foreground",
            )}
          >
            <span className="sr-only">{m.role === "user" ? "You: " : "Guide: "}</span>
            {m.text}
          </p>
        </div>
      ))}
      {busy ? <p className="m-0 text-sm text-muted-foreground">{COPY.thinking}</p> : null}
      <div ref={end} />
    </div>
  );
}
