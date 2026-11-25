"use client";

import { useState } from "react";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { SourcedState } from "@/components/dashboard/sourced-state";
import type { Sourced } from "@/lib/dashboard/source/types";
import { INBOX_DETAIL_LABEL, INBOX_DETAIL_MONEY } from "@/lib/dashboard/inbox";
import { ASK_STATE_COPY, REQUEST_OUTCOME_BADGE, requestOutcomeOf } from "@/lib/studio/ask-state";
import {
  INBOX_GATE_LABEL, SAMPLE_INBOX, actionPlan, actionTaken, decidedLine, formatEstimate, formatRunCost, groupInbox, inboxActionLabel, planSentence,
  type InboxAction, type InboxCost, type InboxGroup, type InboxItem, type InboxList,
} from "@/lib/studio";
import { useInbox, type DecideOutcome } from "./useInbox";

type Decide = (id: string, action: InboxAction) => Promise<DecideOutcome>;
const NOT_SAVED: Record<Exclude<DecideOutcome, "saved">, string> = { failed: "Your answer was not saved. Try again.", already: "This was already answered. Showing the latest." };

const card = "flex min-w-0 flex-col gap-2 rounded-xl border border-(--app-divider) bg-white p-4";
const badge = "w-fit border-(--app-divider) bg-(--app-sidebar) text-(--app-heading)";
const STATUS: Record<InboxItem["status"], string> = { open: "Waiting", approved: "Approved", declined: "Declined", expired: "Expired", cancelled: "Cancelled" };
/** Fixed UTC format so server and client render the same text. */
const day = (iso: string) => iso.slice(0, 10);
const list = "m-0 flex list-none flex-col gap-3 p-0";
const meta = "m-0 flex flex-wrap gap-x-4 gap-y-1 text-sm text-(--app-text-muted)";
/** The quote's own dollar keys, hidden when the card shows its cost line so the estimate is not shown twice. */
const COST_KEYS = new Set(["usd", "costUsd"]);
const planId = (item: InboxItem, action: InboxAction) => `${item.id}-${action}-plan`;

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
          <Button key={action} type="button" variant={i === 0 ? "default" : "outline"} disabled={busy} className="min-h-11 sm:min-h-8" aria-describedby={actionPlan(item, action) ? planId(item, action) : undefined} onClick={() => void answer(action)}>
            {inboxActionLabel(item.gate, action)}
          </Button>
        ))}
      </div>
      {note ? (
        <p role="alert" className="text-sm text-(--app-text-muted)">
          {note}
        </p>
      ) : null}
    </div>
  );
}

/** #177 item 4: what each answer will run, built from the stored item. A decided card says what ran. */
function Plan({ item }: { item: InboxItem }) {
  if (item.status !== "open") {
    const taken = actionTaken(item);
    const plan = taken ? actionPlan(item, taken) : null;
    return plan ? <p className="text-sm text-(--app-text-muted)">{`What ran: ${planSentence(plan)}`}</p> : null;
  }
  const lines = item.actions.flatMap((a) => {
    const p = actionPlan(item, a);
    return p ? [{ a, text: `${inboxActionLabel(item.gate, a)}: ${planSentence(p)}` }] : [];
  });
  if (lines.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 text-sm text-(--app-text-muted)">
      {lines.map(({ a, text }) => (
        <p key={a} id={planId(item, a)} className="m-0 min-w-0 break-words">
          {text}
        </p>
      ))}
    </div>
  );
}

/** Spend applies: the estimate, or "Cost not known" (never $0), and the dollars left under today's cap. */
function Cost({ cost }: { cost: InboxCost }) {
  return (
    <dl className={meta}>
      <div className="flex min-w-0 gap-1">
        <dt>Estimated cost:</dt>
        <dd className="m-0 min-w-0 break-words font-mono">{formatEstimate(cost.estimateUsd)}</dd>
      </div>
      <div className="flex min-w-0 gap-1">
        <dt>Left today:</dt>
        <dd className="m-0 min-w-0 break-words font-mono">{cost.dayLeftUsd === null ? "Not known" : formatRunCost(cost.dayLeftUsd)}</dd>
      </div>
    </dl>
  );
}

function Row({ item, onDecide }: { item: InboxItem; onDecide?: Decide }) {
  const detail = Object.entries(item.detail).filter(([k]) => !(item.cost && COST_KEYS.has(k)));
  // Q3 (#265): a request to the team never expires, and the team's answer is an enum shown as fixed copy.
  const outcome = requestOutcomeOf(item);
  const expires = item.gate !== "capability_request";
  return (
    <li className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 break-words font-medium text-(--app-text)">{INBOX_GATE_LABEL[item.gate]}</p>
        <Badge variant="outline" className={badge}>
          {outcome ? REQUEST_OUTCOME_BADGE[outcome] : STATUS[item.status]}
        </Badge>
      </div>
      {detail.length > 0 ? (
        <dl className={meta}>
          {detail.map(([k, v]) => (
            <div key={k} className="flex min-w-0 gap-1">
              <dt>{Object.hasOwn(INBOX_DETAIL_LABEL, k) ? INBOX_DETAIL_LABEL[k] : k}:</dt>
              <dd className="m-0 min-w-0 break-words font-mono">{typeof v === "number" && INBOX_DETAIL_MONEY.includes(k) ? formatRunCost(v) : String(v)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {item.status === "open" && item.cost ? <Cost cost={item.cost} /> : null}
      <Plan item={item} />
      {outcome ? <p className="text-sm text-(--app-text)">{ASK_STATE_COPY[outcome].line}</p> : null}
      {item.status === "open" ? (
        <p className="text-xs text-(--app-text-muted)">
          Created <time dateTime={item.createdAt}>{day(item.createdAt)}</time>
          {expires ? (
            <>
              {", expires "}
              <time dateTime={item.expiresAt}>{day(item.expiresAt)}</time>
            </>
          ) : null}
        </p>
      ) : (
        <p className="text-xs text-(--app-text-muted)">
          {outcome ? "Closed by Wisentry" : decidedLine(item)}
          {item.decidedAt ? (
            <>
              {" on "}
              <time dateTime={item.decidedAt}>{day(item.decidedAt)}</time>
            </>
          ) : null}
          {". Created "}
          <time dateTime={item.createdAt}>{day(item.createdAt)}</time>
        </p>
      )}
      {item.status === "open" && onDecide ? <Answer item={item} onDecide={onDecide} /> : null}
    </li>
  );
}

/** Several open items of one kind: one summary line that opens the cards. Each card keeps its own buttons, so each is answered alone. */
function Group({ group, onDecide }: { group: InboxGroup; onDecide?: Decide }) {
  if (group.items.length === 1) return <Row item={group.items[0]!} onDecide={onDecide} />;
  return (
    <li className={card}>
      <details className="min-w-0">
        <summary className="min-h-11 cursor-pointer py-2 font-medium text-(--app-text) sm:min-h-8 sm:py-1">{`${group.items.length} waiting: ${INBOX_GATE_LABEL[group.gate]}`}</summary>
        <ul className={`${list} mt-3`}>
          {group.items.map((item) => (
            <Row key={item.id} item={item} onDecide={onDecide} />
          ))}
        </ul>
      </details>
    </li>
  );
}

/** Waiting items (batched by kind), then every past decision, newest first. Nothing is removed from the record. */
function Items({ items, onDecide }: { items: InboxItem[]; onDecide?: Decide }) {
  const groups = groupInbox(items);
  const decided = items.filter((i) => i.status !== "open").sort((a, b) => (b.decidedAt ?? b.createdAt).localeCompare(a.decidedAt ?? a.createdAt));
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <section aria-labelledby="inbox-waiting" className="flex min-w-0 flex-col gap-3">
        <h2 id="inbox-waiting" className="text-xl">
          Waiting
        </h2>
        {groups.length > 0 ? (
          <ul className={list}>
            {groups.map((g) => (
              <Group key={g.key} group={g} onDecide={onDecide} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-(--app-text-muted)">Nothing is waiting on you.</p>
        )}
      </section>
      {decided.length > 0 ? (
        <section aria-labelledby="inbox-decided" className="flex min-w-0 flex-col gap-3">
          <h2 id="inbox-decided" className="text-xl">
            Decided
          </h2>
          <ul className={list}>
            {decided.map((item) => (
              <Row key={item.id} item={item} />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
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
        <p className="text-(--app-text-muted)">What Wisentry is waiting on you for.</p>
        {live === false ? <p className="text-sm text-(--app-text-muted)">Sample data. Real items load when Studio runs in development.</p> : null}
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
