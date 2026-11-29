"use client";

import { useState } from "react";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { SourcedState } from "@/components/dashboard/sourced-state";
import type { Sourced } from "@/lib/dashboard/source/types";
import { INBOX_DETAIL_LABEL, INBOX_DETAIL_MONEY } from "@/lib/dashboard/inbox";
import { INBOX_GATE_LABEL, SAMPLE_INBOX, formatRunCost, inboxActionLabel, type InboxAction, type InboxItem, type InboxList } from "@/lib/studio";
import { useInbox, type DecideOutcome } from "./useInbox";

type Decide = (id: string, action: InboxAction) => Promise<DecideOutcome>;
const NOT_SAVED: Record<Exclude<DecideOutcome, "saved">, string> = { failed: "Your answer was not saved. Try again.", already: "This was already answered. Showing the latest." };

const card = "flex min-w-0 flex-col gap-2 rounded-xl border border-[#d9e6fa] bg-white p-4";
const badge = "w-fit border-[#d9e6fa] bg-[#eef5ff] text-[#00297a]";
const STATUS: Record<InboxItem["status"], string> = { open: "Waiting", approved: "Approved", declined: "Declined", expired: "Expired", cancelled: "Cancelled" };
/** Fixed UTC format so server and client render the same text. */
const day = (iso: string) => iso.slice(0, 10);

const sample: Sourced<InboxList> = { status: "ok", mode: "sample", isSample: true, asOf: "2026-11-17T09:00:00.000Z", data: { items: SAMPLE_INBOX.items } };

/** One button per action the item offers, in the server's order. Disabled while an answer is being saved. */
function Answer({ item, onDecide }: { item: InboxItem; onDecide: Decide }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const answer = async (action: InboxAction) => {
    setBusy(true);
    setNote(null);
    const outcome = await onDecide(item.id, action);
    setBusy(false);
    if (outcome !== "saved") setNote(NOT_SAVED[outcome]);
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2" aria-busy={busy || undefined}>
        {item.actions.map((action, i) => (
          <Button key={action} type="button" variant={i === 0 ? "default" : "outline"} disabled={busy} className="min-h-11 sm:min-h-8" onClick={() => void answer(action)}>
            {inboxActionLabel(item.gate, action)}
          </Button>
        ))}
      </div>
      {note ? (
        <p role="alert" className="text-sm text-[#4a5878]">
          {note}
        </p>
      ) : null}
    </div>
  );
}

function Row({ item, onDecide }: { item: InboxItem; onDecide?: Decide }) {
  const detail = Object.entries(item.detail);
  return (
    <li className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 break-words font-medium text-[#07122b]">{INBOX_GATE_LABEL[item.gate]}</p>
        <Badge variant="outline" className={badge}>
          {STATUS[item.status]}
        </Badge>
      </div>
      {detail.length > 0 ? (
        <dl className="m-0 flex flex-wrap gap-x-4 gap-y-1 text-sm text-[#4a5878]">
          {detail.map(([k, v]) => (
            <div key={k} className="flex min-w-0 gap-1">
              <dt>{Object.hasOwn(INBOX_DETAIL_LABEL, k) ? INBOX_DETAIL_LABEL[k] : k}:</dt>
              <dd className="m-0 min-w-0 break-words font-mono">{typeof v === "number" && INBOX_DETAIL_MONEY.includes(k) ? formatRunCost(v) : String(v)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <p className="text-xs text-[#4a5878]">
        Created <time dateTime={item.createdAt}>{day(item.createdAt)}</time>
        {item.status === "open" ? (
          <>
            , expires <time dateTime={item.expiresAt}>{day(item.expiresAt)}</time>
          </>
        ) : item.decidedAt ? (
          <>
            , decided <time dateTime={item.decidedAt}>{day(item.decidedAt)}</time>
          </>
        ) : null}
      </p>
      {item.status === "open" && onDecide ? <Answer item={item} onDecide={onDecide} /> : null}
    </li>
  );
}

function Items({ items, onDecide }: { items: InboxItem[]; onDecide?: Decide }) {
  // Waiting first, then the rest, each in the order the server gave.
  const sorted = [...items.filter((i) => i.status === "open"), ...items.filter((i) => i.status !== "open")];
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {sorted.map((item) => (
        <Row key={item.id} item={item} onDecide={onDecide} />
      ))}
    </ul>
  );
}

/**
 * The approval inbox. `live` comes from the server page (DEPLOY_ENV=development): true reads the gateway and offers the item's
 * answers (approve, decline and the gate's own wording), false shows labelled sample rows with no buttons, undefined means still
 * deciding and shows a skeleton.
 */
export function InboxPage({ live }: { live?: boolean }) {
  const { value, retry, decide } = useInbox(live === true);
  const shown = live === undefined ? undefined : live ? value : sample;
  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-5 px-4 py-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-3xl sm:text-4xl">Inbox</h1>
        <p className="text-[#4a5878]">What Wisentry is waiting on you for.</p>
        {live === false ? <p className="text-sm text-[#4a5878]">Sample data. Real items load when Studio runs in development.</p> : null}
      </div>
      <SourcedState
        value={shown}
        onRetry={retry}
        emptyTitles={{ no_data: { title: "Nothing waiting", hint: "Wisentry will ask here before it acts." } }}
        emptyActions={{ no_data: { label: "Back to Studio", href: "/studio" } }}
      >
        {(data) => <Items items={data.items} onDecide={live ? decide : undefined} />}
      </SourcedState>
    </div>
  );
}
