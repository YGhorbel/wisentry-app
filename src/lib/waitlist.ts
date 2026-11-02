import type { WaitlistValues } from "@/components/landing/waitlist-validation";

/** Waitlist submission. No backend yet: resolves after a short delay and sends nothing anywhere.
 *  BACKEND: replace the body with a POST to the waitlist endpoint and throw on a non-2xx response. */
export async function submitWaitlist(values: WaitlistValues): Promise<void> {
  void values;
  await new Promise((resolve) => setTimeout(resolve, 600));
}
