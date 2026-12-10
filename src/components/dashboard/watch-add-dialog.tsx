"use client";

import { useState } from "react";
import { PlusIcon } from "lucide-react";
import { Button } from "@/components/shadcn/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/shadcn/dialog";
import { Input } from "@/components/shadcn/input";
import { Label } from "@/components/shadcn/label";
import { WATCH_CAP, watchErrorMessage, type WatchWriteResult } from "@/lib/dashboard/monitor-view";

export type WatchCompetitor = { id: string; name: string };

/** True for a text that parses as an http or https address. The server checks again, and the agents server is stricter (https only). */
function isWebAddress(v: string): boolean {
  try {
    const p = new URL(v).protocol;
    return p === "https:" || p === "http:";
  } catch {
    return false;
  }
}

type Props = {
  competitors: WatchCompetitor[];
  count: number;
  add(entityId: string, url: string): Promise<WatchWriteResult>;
};

/** The Add page button and its dialog. Errors stay in the dialog; it closes only when the server accepted the page. */
export function WatchAddDialog({ competitors, count, add }: Props) {
  const [open, setOpen] = useState(false);
  const [entityId, setEntityId] = useState(competitors[0]?.id ?? "");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const atCap = count >= WATCH_CAP;
  const noCompetitor = competitors.length === 0;

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) { setError(null); setUrl(""); setEntityId((cur) => (competitors.some((c) => c.id === cur) ? cur : (competitors[0]?.id ?? ""))); }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const trimmed = url.trim();
    if (!trimmed) return setError("Enter the address of the page to watch.");
    if (!isWebAddress(trimmed)) return setError("Enter a full page address that starts with https://.");
    setBusy(true);
    setError(null);
    try {
      const r = await add(entityId, trimmed);
      if (r.ok) setOpen(false);
      else setError(watchErrorMessage(r));
    } catch {
      setError(watchErrorMessage({ ok: false, code: "unavailable" }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogTrigger render={<Button type="button" variant="outline" className="min-h-11 w-fit" disabled={atCap || noCompetitor} />}>
          <PlusIcon aria-hidden />
          Add page
        </DialogTrigger>
        <DialogContent>
          <form onSubmit={submit} className="grid gap-4" noValidate>
            <DialogHeader>
              <DialogTitle>Add a page to watch</DialogTitle>
              <DialogDescription>
                We check it once a day and tell you when it changes. {count} of {WATCH_CAP} pages watched.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-1.5">
              <Label htmlFor="watch-competitor">Competitor</Label>
              <select
                id="watch-competitor"
                value={entityId}
                onChange={(e) => setEntityId(e.target.value)}
                className="h-11 w-full rounded-lg border border-input bg-transparent px-2.5 text-base md:text-sm"
              >
                {competitors.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="watch-url">Page address</Label>
              <Input
                id="watch-url"
                type="url"
                inputMode="url"
                autoComplete="off"
                placeholder="https://"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                aria-invalid={error ? true : undefined}
                className="h-11"
              />
            </div>
            {error ? <p role="alert" className="rounded-lg border border-(--app-divider) bg-(--app-canvas) px-3 py-2 text-sm text-(--app-text)">{error}</p> : null}
            <DialogFooter>
              <Button type="submit" className="min-h-11" disabled={busy}>
                {busy ? "Adding" : "Add"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {atCap ? <p className="text-xs text-(--app-text-muted)">You are watching {WATCH_CAP} of {WATCH_CAP} pages. Remove one to add another.</p> : null}
      {noCompetitor ? <p className="text-xs text-(--app-text-muted)">Add a competitor first, then pick one of its pages.</p> : null}
    </div>
  );
}
