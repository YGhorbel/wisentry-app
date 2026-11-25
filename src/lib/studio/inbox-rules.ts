/**
 * Rules for the approval inbox (#177 item 4), as pure helpers for the Inbox page.
 * Every sentence is built from the stored item (gate, run kind, action, detail numbers) through fixed tables, never from free text.
 * One item is answered at a time: grouping only changes how open items are shown, never how they are answered.
 */
import type { InboxAction, InboxDecidedBy, InboxGate, InboxItem, InboxStatus } from "@/lib/dashboard/inbox";

/** What an answer will run: the verb, what it acts on, and how far it reaches. */
export type ActionPlan = { verb: string; target: string; scope: string };

/** Plain names for the run kinds that open a quote. Anything else is "this run". */
const RUN_LABEL: Record<string, string> = { insight_explore: "Explore insights", insight_segments: "Segments", insight_objections: "Objections" };

const money = (v: unknown): string | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? `$${v.toFixed(2)}` : null);
const runOf = (runKind: string) => (Object.hasOwn(RUN_LABEL, runKind) ? `the ${RUN_LABEL[runKind]} run` : "this run");

type Item = Pick<InboxItem, "gate" | "runKind" | "detail">;
type Plans = Partial<Record<InboxAction, (i: Item) => ActionPlan>>;
const PLANS: Record<InboxGate, Plans> = {
  quote: {
    approve: (i) => ({ verb: "Start", target: runOf(i.runKind), scope: "one run, for this project only" }),
    decline: (i) => ({ verb: "Stop", target: runOf(i.runKind), scope: "nothing is spent" }),
  },
  day_cap: {
    raise_limit: (i) => ({ verb: "Raise", target: `this project's daily limit by ${money(i.detail.raiseUsd) ?? "the set amount"}`, scope: "today (UTC) only" }),
    wait: (i) => ({ verb: "Keep", target: i.detail.reason === "total_day_cap" ? "the overall daily limit" : "this project's daily limit", scope: "runs start again at 00:00 UTC" }),
  },
  monthly_cap: {
    raise_limit: (i) => ({ verb: "Raise", target: `this project's monthly limit by ${money(i.detail.raiseUsd) ?? "the set amount"}`, scope: "this month, never above the overall limit" }),
    wait: (i) => ({ verb: "Keep", target: i.detail.reason === "total_cap" ? "the overall monthly limit" : "this project's monthly limit", scope: "runs start again on the 1st (UTC)" }),
  },
  brief_change: {
    approve: (i) => ({ verb: "Accept", target: `the proposed change to your Brief${typeof i.detail.version === "number" ? ` (version ${i.detail.version})` : ""}`, scope: "your Brief only" }),
    decline: () => ({ verb: "Keep", target: "your current Brief", scope: "the change is dropped" }),
  },
  alert: {
    acknowledge: () => ({ verb: "Mark", target: "this alert as seen", scope: "nothing else changes" }),
    dismiss: () => ({ verb: "Dismiss", target: "this alert", scope: "nothing else changes" }),
  },
  // Founder chat step 7: the founder already said yes in the chat; the inbox only lets them take the request back.
  capability_request: {
    dismiss: () => ({ verb: "Withdraw", target: "your request to the team", scope: "nothing else changes" }),
  },
};

/** The plan for one action on one item. Null for an action the gate never offers. */
export const actionPlan = (item: Item, action: InboxAction): ActionPlan | null => PLANS[item.gate][action]?.(item) ?? null;
export const planSentence = (p: ActionPlan): string => `${p.verb} ${p.target} (${p.scope}).`;

/** Answers that approve, as the agents service maps them. Each item offers one approving and one declining action. */
const APPROVING: readonly InboxAction[] = ["approve", "raise_limit", "acknowledge"];
/** The action a decided item ran, read from its outcome and its own actions. Null while open, and for expired or cancelled items. */
export function actionTaken(item: Pick<InboxItem, "status" | "actions">): InboxAction | null {
  if (item.status !== "approved" && item.status !== "declined") return null;
  const approving = item.status === "approved";
  return item.actions.find((a) => APPROVING.includes(a) === approving) ?? null;
}

const OUTCOME: Record<Exclude<InboxStatus, "open">, string> = { approved: "Approved", declined: "Declined", expired: "Expired", cancelled: "Cancelled" };
const WHO: Record<InboxDecidedBy, string> = { you: "by you", someone_else: "by someone else on this project", wisentry: "closed by Wisentry" };
/** "Approved by you", "Expired, closed by Wisentry". The page adds the date. */
export function decidedLine(item: Pick<InboxItem, "status" | "decidedBy">): string {
  if (item.status === "open") return "";
  const outcome = OUTCOME[item.status];
  if (!item.decidedBy) return outcome;
  return item.decidedBy === "wisentry" ? `${outcome}, ${WHO.wisentry}` : `${outcome} ${WHO[item.decidedBy]}`;
}

export type InboxGroup = { key: string; gate: InboxGate; items: InboxItem[] };
/** Open items grouped by gate and run kind, in the order each group first appears. Decided items are left out. */
export function groupInbox(items: readonly InboxItem[]): InboxGroup[] {
  const groups = new Map<string, InboxGroup>();
  for (const i of items) {
    if (i.status !== "open") continue;
    const key = `${i.gate}:${i.runKind}`;
    const g = groups.get(key) ?? { key, gate: i.gate, items: [] };
    g.items.push(i);
    groups.set(key, g);
  }
  return [...groups.values()];
}

/** An estimate in dollars. Not known (null, or not above 0) is said in words, and a tiny estimate is never rounded to $0.00. */
export function formatEstimate(usd: number | null): string {
  if (usd === null || !Number.isFinite(usd) || usd <= 0) return "Cost not known";
  return usd < 0.005 ? "less than $0.01" : `$${usd.toFixed(2)}`;
}
