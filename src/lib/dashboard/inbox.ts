/**
 * Data contract of the approval inbox (P10), for the founder's inbox page. Types only: the page itself is not built here.
 * An `alert` item comes from the monitor (step J): detail holds the alert id, its rule, the subject id and day, and the before/after numbers (`b_*` and `a_*`); the evidence it cites is read from `GET /api/monitor/alerts`.
 * Read through `GET /api/inbox`; answer through `POST /api/inbox/:id/decide` with `{action}`; start an explore run (which then waits in the inbox
 * for its quote to be approved) with `POST /api/inbox/explore`. Every item holds numbers and ids only, never text from a post or a founder.
 */
export type InboxGate = "quote" | "monthly_cap" | "day_cap" | "brief_change" | "alert" | "capability_request";
export type InboxAction = "approve" | "decline" | "raise_limit" | "wait" | "acknowledge" | "dismiss";
export type InboxStatus = "open" | "approved" | "declined" | "expired" | "cancelled";

export type InboxItem = {
  id: string;
  gate: InboxGate;
  /** Short numbers, booleans and ids: for a quote the calls and dollars, for a monthly limit the reason and the amount that would be added. */
  detail: Record<string, string | number | boolean | null>;
  /** What the person may answer, in the order to show the buttons. */
  actions: InboxAction[];
  status: InboxStatus;
  runKind: string;
  runId: string;
  createdAt: string;
  expiresAt: string;
  decidedAt?: string;
  /** Who answered (#177 item 4), never a raw user id: the person reading, someone else on the project, or Wisentry itself (expired, replaced). */
  decidedBy?: InboxDecidedBy;
  /** Open quotes only, the gate where approving starts paid work. Null means not known and is never shown as $0. */
  cost?: InboxCost;
  /** Q3 (#265): the team's outcome on a capability_request, set by Wisentry only. An enum, never text. */
  outcome?: InboxOutcome;
};
export type InboxOutcome = "seen" | "not_planned" | "added";
export type InboxDecidedBy = "you" | "someone_else" | "wisentry";
export type InboxCost = { estimateUsd: number | null; dayLeftUsd: number | null };
export type InboxList = { items: InboxItem[] };
export type InboxDecision = { status: "approved" | "declined" };

/** Plain labels for the buttons and gates, so the page does not invent wording. */
export const INBOX_GATE_LABEL: Record<InboxGate, string> = { quote: "Approve the cost of this run", monthly_cap: "Monthly limit reached", day_cap: "Daily limit reached", brief_change: "Review a change to your Brief", alert: "Something moved", capability_request: "Ask the team to add this" };
export const INBOX_ACTION_LABEL: Record<InboxAction, string> = { approve: "Approve", decline: "Decline", raise_limit: "Raise the limit", wait: "Wait", acknowledge: "Got it", dismiss: "Dismiss" };
/** "Wait" names when the cap resets: a day cap at midnight UTC, a month cap on the 1st. */
const WAIT_LABEL: Partial<Record<InboxGate, string>> = { day_cap: "Wait until tomorrow (UTC)", monthly_cap: "Wait until next month" };
/** The button label for an action on an item of this gate. Use this rather than INBOX_ACTION_LABEL for cap items. */
export const inboxActionLabel = (gate: InboxGate, action: InboxAction): string => (action === "wait" ? WAIT_LABEL[gate] : undefined) ?? INBOX_ACTION_LABEL[action];

/** Readable names for the detail keys the three producers write. An unknown key is shown as it is. */
export const INBOX_DETAIL_LABEL: Record<string, string> = { calls: "Model calls", usd: "Estimated cost", costUsd: "Estimated cost", mode: "Mode", rule: "Rule", before: "Before", after: "After", reason: "Reason", raiseUsd: "Amount to add" };
/** Detail keys whose number is dollars. */
export const INBOX_DETAIL_MONEY: readonly string[] = ["usd", "costUsd", "raiseUsd"];
