"use client";

import { Badge } from "@/components/shadcn/badge";
import { SourcedState } from "@/components/dashboard/sourced-state";
import type { Sourced } from "@/lib/dashboard/source/types";
import { INBOX_DETAIL_LABEL, INBOX_DETAIL_MONEY } from "@/lib/dashboard/inbox";
import { INBOX_GATE_LABEL, SAMPLE_INBOX, formatRunCost, type InboxItem, type InboxList } from "@/lib/studio";
import { useInbox } from "./useInbox";

const card = "flex min-w-0 flex-col gap-2 rounded-xl border border-[#d9e6fa] bg-white p-4";
const badge = "w-fit border-[#d9e6fa] bg-[#eef5ff] text-[#00297a]";
const STATUS: Record<InboxItem["status"], string> = { open: "Waiting", approved: "Approved", declined: "Declined", expired: "Expired", cancelled: "Cancelled" };
/** Fixed UTC format so server and client render the same text. */
const day = (iso: string) => iso.slice(0, 10);

const sample: Sourced<InboxList> = { status: "ok", mode: "sample", isSample: true, asOf: "2026-11-17T09:00:00.000Z", data: { items: SAMPLE_INBOX.items } };

function Row({ item }: { item: InboxItem }) {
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
        ) : null}
      </p>
    </li>
  );
}

function Items({ items }: { items: InboxItem[] }) {
  // Waiting first, then the rest, each in the order the server gave.
  const sorted = [...items.filter((i) => i.status === "open"), ...items.filter((i) => i.status !== "open")];
  return (
    <>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {sorted.map((item) => (
          <Row key={item.id} item={item} />
        ))}
      </ul>
      <p className="mt-3 text-sm text-[#4a5878]">[PLACEHOLDER: approve and decline buttons come in a later brick. This page only reads.]</p>
    </>
  );
}

/**
 * Read-only approval inbox. `live` comes from the server page (DEPLOY_ENV=development): true reads the gateway,
 * false shows labelled sample rows, undefined means still deciding and shows a skeleton.
 */
export function InboxPage({ live }: { live?: boolean }) {
  const { value, retry } = useInbox(live === true);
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
        {(data) => <Items items={data.items} />}
      </SourcedState>
    </div>
  );
}
