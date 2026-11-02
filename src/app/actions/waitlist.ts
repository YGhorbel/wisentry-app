"use server";

import { headers } from "next/headers";
import { after } from "next/server";
import { readWaitlistConfig } from "@/server/config";
import { createMemoryStore } from "@/server/db/memory-store";
import { createDataApiStore } from "@/server/db/store";
import { clientIp, hashIp } from "@/server/waitlist/client-ip";
import { sendWelcome } from "@/server/waitlist/email";
import { createWarmUp, joinWaitlist, type JoinDeps } from "@/server/waitlist/service";
import { notifySlack } from "@/server/waitlist/slack";
import type { JoinResult, WaitlistSubmission } from "@/server/waitlist/submission";
import { verifyTurnstile } from "@/server/waitlist/turnstile";

const log: JoinDeps["log"] = (event, detail) => console.info(JSON.stringify({ event, ...detail }));

let deps: JoinDeps | undefined;
let warmUp: (() => Promise<void>) | undefined;

function buildDeps(): JoinDeps {
  const cfg = readWaitlistConfig(process.env);
  if (!cfg) {
    // Local dev without AWS: keep signups in memory and print what would be sent.
    console.info("[waitlist] dev mode: in-memory store, no email or Slack");
    return {
      store: createMemoryStore(),
      verifyTurnstile: async () => true,
      sendWelcome: async (row) => console.info(`[waitlist] would email welcome (${row.mode})`),
      notifyTeam: async (_row, { inserted }) => console.info(`[waitlist] would ping Slack (${inserted ? "new" : "updated"})`),
      defer: (task) => void task(),
      ipHash: (ip) => hashIp(ip, "dev"),
      now: () => new Date(),
      log,
    };
  }
  return {
    store: createDataApiStore(cfg.db, cfg.ses.region),
    verifyTurnstile: (token, ip) => verifyTurnstile(token, ip, cfg.turnstileSecret),
    sendWelcome: (row) => sendWelcome(row, cfg.ses),
    notifyTeam: (row, opts) => notifySlack(cfg.slackWebhookUrl, row, opts),
    defer: (task) => after(task),
    ipHash: (ip) => hashIp(ip, cfg.ipHashSalt),
    now: () => new Date(),
    log,
  };
}

/** Waitlist submit from the dialog. Returns only a JoinResult: never raw errors or stored data. */
export async function joinWaitlistAction(input: WaitlistSubmission): Promise<JoinResult> {
  deps ??= buildDeps();
  const ip = clientIp(await headers());
  return joinWaitlist(input, { ip }, deps);
}

/** Called when the dialog opens so a paused database is awake by the time the person submits. Returns nothing. */
export async function warmWaitlistAction(): Promise<void> {
  deps ??= buildDeps();
  warmUp ??= createWarmUp(deps);
  await warmUp();
}
