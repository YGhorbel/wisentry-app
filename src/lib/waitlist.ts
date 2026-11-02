import { joinWaitlistAction } from "@/app/actions/waitlist";
import type { JoinResult, WaitlistSubmission } from "@/server/waitlist/submission";

/** Sends the waitlist form to the server. Network errors and stale deploys come back as `reason: "error"`. */
export async function submitWaitlist(values: WaitlistSubmission): Promise<JoinResult> {
  try {
    return await joinWaitlistAction(values);
  } catch {
    return { ok: false, reason: "error" };
  }
}
