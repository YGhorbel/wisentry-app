"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, CircleDashed, Eye, Sparkles } from "lucide-react";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/shadcn/collapsible";
import { Input } from "@/components/shadcn/input";
import { Progress, ProgressLabel } from "@/components/shadcn/progress";
import { cn } from "@/lib/utils";
import { COPY, LIST_FIELDS, MAIN_FIELDS, MORE_FIELDS } from "./copy";
import { FirstRunStatus } from "./FirstRunStatus";
import type { FieldStatus, PanelField, PanelState } from "./types";

const ICON: Record<FieldStatus, typeof Check> = { confirmed: Check, observed: Eye, inferred: Sparkles, missing: CircleDashed };
const TONE: Record<FieldStatus, string> = {
  confirmed: "bg-success/10 text-success",
  observed: "bg-secondary text-secondary-foreground",
  inferred: "bg-white text-[#92400e] ring-1 ring-inset ring-[#92400e]/30",
  missing: "bg-mist text-muted ring-1 ring-inset ring-line",
};

export function StatusBadge({ status }: { status: FieldStatus }) {
  const Icon = ICON[status];
  return (
    <Badge variant="secondary" className={cn("shrink-0", TONE[status])}>
      <Icon aria-hidden="true" />
      {COPY.statuses[status][0]}
    </Badge>
  );
}

const show = (v: PanelField["value"]) => (Array.isArray(v) ? v.join(", ") : (v ?? ""));

/** Text only. Brief values come from the founder and from fetched pages, so they are never parsed as markup. */
function FieldRow({ f, onEdit }: { f: PanelField; onEdit: (field: string, value: string | string[]) => Promise<boolean> }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const label = COPY.fields[f.field] ?? f.field;
  const current = show(f.value);

  const wasEditing = useRef(false);
  useEffect(() => {
    if (wasEditing.current && !editing) opener.current?.focus({ preventScroll: true });
    wasEditing.current = editing;
  }, [editing]);

  const start = () => { setDraft(current); setFailed(false); setEditing(true); };
  const commit = async () => {
    const text = draft.trim();
    if (!text || text === current) { setEditing(false); return; }
    setSaving(true);
    const value = LIST_FIELDS.includes(f.field) ? text.split(",").map((s) => s.trim()).filter(Boolean) : text;
    const ok = await onEdit(f.field, value);
    setSaving(false);
    setFailed(!ok);
    if (ok) setEditing(false);
  };

  return (
    <li className="flex flex-col gap-1.5 border-b border-line py-3 last:border-b-0" data-field={f.field}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-foreground">{label}</span>
        <StatusBadge status={f.status} />
      </div>
      {editing ? (
        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void commit(); }}>
          <Input
            autoFocus
            value={draft}
            maxLength={500}
            aria-label={`Edit ${label}`}
            aria-invalid={failed || undefined}
            aria-describedby={failed ? `err-${f.field}` : undefined}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setEditing(false); } }}
          />
          {failed ? <p id={`err-${f.field}`} role="alert" className="m-0 text-sm text-danger">{COPY.saveFailed}</p> : null}
          <div className="flex gap-2">
            <Button type="submit" className="h-11 px-4" disabled={saving}>{COPY.save}</Button>
            <Button type="button" variant="ghost" className="h-11 px-4" onClick={() => setEditing(false)}>{COPY.cancel}</Button>
          </div>
        </form>
      ) : (
        <button
          ref={opener}
          type="button"
          onClick={start}
          aria-label={`Edit ${label}: ${current || COPY.notSet}`}
          className="min-h-11 w-full rounded-md px-1 py-1 text-left text-sm [overflow-wrap:anywhere] hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-azure"
        >
          {current ? <span className="text-foreground">{current}</span> : <span className="text-muted-foreground">{COPY.notSet}</span>}
        </button>
      )}
      {f.status === "inferred" && f.basis ? <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Why: {f.basis}</p> : null}
    </li>
  );
}

export function BriefPanel({ panel, onEdit }: { panel: PanelState; onEdit: (field: string, value: string | string[]) => Promise<boolean> }) {
  const by = new Map(panel.fields.map((f) => [f.field, f]));
  const row = (name: string) => <FieldRow key={name} f={by.get(name) ?? { field: name, status: "missing" }} onEdit={onEdit} />;
  return (
    <section aria-labelledby="brief-title" className="flex min-w-0 flex-col gap-3">
      <div>
        <h2 id="brief-title" className="font-display text-lg font-semibold text-foreground">{COPY.panelTitle}</h2>
        <p className="text-sm text-muted-foreground">{COPY.panelHint}</p>
      </div>
      {panel.notice === "suggestions_unavailable" ? (
        <p role="status" className="rounded-lg bg-mist p-3 text-sm text-foreground">{COPY.suggestionsUnavailable}</p>
      ) : null}
      {panel.finalized ? (
        <div role="status" className="rounded-lg bg-secondary p-3 text-sm">
          <p className="font-semibold text-foreground">{COPY.doneTitle}</p>
          <p className="text-muted-foreground">{COPY.doneBody(panel.version)}</p>
          <FirstRunStatus />
        </div>
      ) : null}
      <Progress value={panel.filled} max={panel.total} getAriaValueText={() => COPY.progress(panel.filled, panel.total)}>
        <ProgressLabel className="text-sm font-medium text-foreground">{COPY.progress(panel.filled, panel.total)}</ProgressLabel>
      </Progress>
      <ul className="m-0 list-none p-0">{MAIN_FIELDS.map(row)}</ul>
      <Collapsible>
        <CollapsibleTrigger className="group flex min-h-11 items-center gap-1 text-sm font-medium text-azure-link focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-azure">
          {COPY.more}
          <ChevronDown aria-hidden="true" className="size-4 transition-transform group-aria-expanded:rotate-180 motion-reduce:transition-none" />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul className="m-0 list-none p-0">{MORE_FIELDS.map(row)}</ul>
        </CollapsibleContent>
      </Collapsible>
      <Collapsible>
        <CollapsibleTrigger className="min-h-11 text-sm text-muted-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-azure">{COPY.legendTitle}</CollapsibleTrigger>
        <CollapsibleContent>
          <dl className="m-0 mt-2 flex flex-col gap-2 text-sm">
            {(Object.keys(COPY.statuses) as FieldStatus[]).map((s) => (
              <div key={s} className="flex flex-col gap-0.5"><dt><StatusBadge status={s} /></dt><dd className="m-0 text-muted-foreground">{COPY.statuses[s][1]}</dd></div>
            ))}
          </dl>
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}
