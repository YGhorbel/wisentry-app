import { connection } from "next/server";
import { InboxBadge } from "./InboxBadge";
import { InboxPage } from "./InboxPage";

/** Reads DEPLOY_ENV per request (never at build time) and tells the client whether to call the gateway. */
const isLive = () => process.env.DEPLOY_ENV === "development";

export async function InboxPageLoader() {
  await connection();
  return <InboxPage live={isLive()} />;
}

export async function InboxBadgeLoader() {
  await connection();
  return <InboxBadge live={isLive()} />;
}
