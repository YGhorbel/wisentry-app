import type { InboxStore } from "../inbox/store";
import type { MonitorStore } from "../monitor/run-store";
import type { ProjectStore } from "../projects/store";
import { SIGNIN_USER_ID, type SigninStore } from "../signin/store";
import { composeDigest, type DigestCounts } from "./compose";
import type { DigestPrefStore } from "./store";

export type DigestDeps = {
  signin: Pick<SigninStore, "emailOf">;
  projects: Pick<ProjectStore, "owner">;
  inbox: Pick<InboxStore, "list">;
  monitor: Pick<MonitorStore, "listAlerts">;
  prefs: DigestPrefStore;
  now?: () => Date;
};

export type DigestResult =
  | { status: "ready"; to: string; subject: string; text: string; counts: DigestCounts }
  | { status: "empty" | "opted_out" | "no_account" };

/** Routed alerts read per digest: the composer keeps the last 7 days of them. */
const ALERT_LIMIT = 200;

/**
 * A8: the digest for one founder. The recipient is the account email of a magic-link user (app.users, set only by a redeemed link,
 * so verified), and only for that user's own sign-in project `proj-<user id>`. No address is ever read from a project, a Brief
 * or a request. Returns "empty" when there is nothing to report: the caller sends nothing then.
 */
export async function buildDigest(deps: DigestDeps, id: { userId: string; projectId: string }): Promise<DigestResult> {
  if (!SIGNIN_USER_ID.test(id.userId) || id.projectId !== `proj-${id.userId}`) return { status: "no_account" };
  if ((await deps.projects.owner(id.projectId)) !== id.userId) return { status: "no_account" };
  const to = await deps.signin.emailOf(id.userId);
  if (!to) return { status: "no_account" };
  if (await deps.prefs.optedOut(id.projectId)) return { status: "opted_out" };
  const now = (deps.now ?? (() => new Date()))();
  const [inbox, alerts] = await Promise.all([deps.inbox.list(id.projectId, "open"), deps.monitor.listAlerts(id.projectId, { status: "routed", limit: ALERT_LIMIT })]);
  const d = composeDigest({ inbox, alerts, now });
  if (!d) return { status: "empty" };
  return { status: "ready", to, ...d };
}
