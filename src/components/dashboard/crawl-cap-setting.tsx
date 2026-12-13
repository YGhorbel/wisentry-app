"use client";

import { useId, useRef, useState } from "react";
import { CRAWL_PAGE_CAP_MAX, CrawlPageCap } from "@/lib/dashboard/crawl-cap";
import { Panel } from "./chrome";

type Props = {
  /** The saved setting; null means none (the default cap applies). */
  value: number | null;
  /** The write (live only). Left out, edits stay in this tab. */
  save?: (patch: { crawlPageCap: number | null }) => Promise<{ ok: boolean }>;
};

/** Q5: the most pages one crawl of this project reads. It can only lower the server's own limit. */
export function CrawlCapSetting({ value, save }: Props) {
  const id = useId();
  const [text, setText] = useState(value === null ? "" : String(value));
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "invalid" | "failed">("idle");
  const inputRef = useRef<HTMLInputElement>(null);

  async function onSave() {
    // A number field reads "" when it holds text that is not a number (letters, a lone "e"), and React may not even fire
    // onChange for it. Without this check Save would treat that as "empty" and clear the setting.
    if (inputRef.current?.validity.badInput) { setStatus("invalid"); return; }
    const trimmed = text.trim();
    const parsed = trimmed === "" ? null : CrawlPageCap.safeParse(Number(trimmed));
    if (parsed && !parsed.success) { setStatus("invalid"); return; }
    if (!save) return;
    setStatus("saving");
    const r = await save({ crawlPageCap: parsed ? parsed.data : null }).catch(() => ({ ok: false }));
    setStatus(r.ok ? "saved" : "failed");
  }

  return (
    <Panel>
      <form noValidate className="grid max-w-xl gap-2" onSubmit={(e) => { e.preventDefault(); void onSave(); }}>
        <label htmlFor={id} className="text-sm">Crawl page cap</label>
        <div className="flex items-center gap-2 text-sm">
          <input
            ref={inputRef}
            id={id}
            type="number"
            inputMode="numeric"
            min={1}
            max={CRAWL_PAGE_CAP_MAX}
            step={1}
            value={text}
            onChange={(e) => { setText(e.target.value); setStatus("idle"); }}
            aria-describedby={`${id}-hint`}
            className="h-9 w-24 rounded-lg border border-border px-2"
          />
          <span>pages</span>
          {save ? (
            <button type="submit" disabled={status === "saving"} className="h-9 rounded-lg border border-border px-3">Save</button>
          ) : null}
        </div>
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          Most pages one crawl of this site reads, from 1 to {CRAWL_PAGE_CAP_MAX}. Leave it empty for the default. It can only lower the server&apos;s limit.
        </p>
        {status === "invalid" ? <p role="alert" className="text-xs">Enter a whole number from 1 to {CRAWL_PAGE_CAP_MAX}, or leave it empty.</p> : null}
        {status === "failed" ? <p role="alert" className="text-xs">Could not save. Try again.</p> : null}
        {status === "saved" ? <p role="status" className="text-xs text-muted-foreground">Saved.</p> : null}
      </form>
    </Panel>
  );
}
