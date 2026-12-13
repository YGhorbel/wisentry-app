"use client";

import { useState, type Ref } from "react";
import { SendHorizontal } from "lucide-react";
import { Button } from "@/components/shadcn/button";
import { Textarea } from "@/components/shadcn/textarea";
import { COPY } from "./copy";

export const MAX_CHARS = 2000;

/** `variant`: Send is the primary only while describing is the step (issue #246, O2: one primary per state). */
export function Composer({ onSend, busy, disabled, ref, variant = "primary" }: { onSend: (text: string) => void; busy: boolean; disabled: boolean; ref?: Ref<HTMLTextAreaElement>; variant?: "primary" | "secondary" }) {
  const [text, setText] = useState("");
  const submit = () => {
    const t = text.trim();
    if (!t || busy || disabled) return;
    onSend(t);
    setText("");
  };
  return (
    <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <label htmlFor="ob-message" className="sr-only">{COPY.composerLabel}</label>
      <Textarea
        id="ob-message"
        ref={ref}
        rows={2}
        value={text}
        maxLength={MAX_CHARS}
        disabled={disabled}
        placeholder={COPY.placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
        className="min-h-12 max-h-32 flex-1 resize-none text-base"
      />
      <Button type="submit" variant={variant === "primary" ? "default" : "outline"} disabled={busy || disabled || !text.trim()} className="h-12 min-w-12 gap-1.5 px-4">
        <SendHorizontal aria-hidden="true" />
        <span>{COPY.send}</span>
      </Button>
    </form>
  );
}
