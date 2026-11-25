"use client";

import { ArrowUpIcon, PlusIcon, SquareIcon } from "lucide-react";
import { forwardRef, type KeyboardEvent } from "react";
import { Button } from "@/components/shadcn/button";
import { Textarea } from "@/components/shadcn/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/shadcn/tooltip";

type Props = {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  /** While an answer is coming in (disabled and given), Send becomes Stop. */
  onStop?: () => void;
};

/** Prompt box. Enter sends, Shift+Enter adds a line. Attach is shown disabled until files exist. Stop replaces Send mid-answer. */
export const Composer = forwardRef<HTMLTextAreaElement, Props>(function Composer(
  { value, onChange, onSubmit, disabled, placeholder = "Ask about your market...", onStop },
  ref,
) {
  const send = () => {
    const text = value.trim();
    if (text && !disabled) onSubmit(text);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  };
  return (
    <div id="studio-prompt" className="rounded-2xl border border-(--app-border-input) bg-white p-3 shadow-sm focus-within:ring-[3px] focus-within:ring-(--app-focus) focus-within:ring-offset-2">
      <Textarea
        ref={ref}
        value={value}
        rows={2}
        aria-label="Your question"
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        className="min-h-14 resize-none border-0 bg-transparent p-1 text-base shadow-none focus-visible:ring-0"
      />
      <div className="mt-2 flex items-center justify-between">
        <Tooltip>
          <TooltipTrigger render={<span tabIndex={0} className="inline-flex rounded-full" />}>
            <Button type="button" variant="ghost" size="icon" disabled aria-label="Attach a file" className="size-11 rounded-full sm:size-9">
              <PlusIcon aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Not available yet</TooltipContent>
        </Tooltip>
        {disabled && onStop ? (
          <Button
            type="button"
            size="icon"
            aria-label="Stop answering"
            onClick={onStop}
            className="size-11 cursor-pointer rounded-full bg-(--app-primary) text-white hover:bg-(--app-primary-hover) sm:size-9"
          >
            <SquareIcon aria-hidden />
          </Button>
        ) : (
          <Button
            type="button"
            size="icon"
            aria-label="Send"
            disabled={disabled || !value.trim()}
            onClick={send}
            className="size-11 cursor-pointer rounded-full bg-(--app-primary) text-white hover:bg-(--app-primary-hover) sm:size-9"
          >
            <ArrowUpIcon aria-hidden />
          </Button>
        )}
      </div>
    </div>
  );
});
