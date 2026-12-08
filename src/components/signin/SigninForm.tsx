"use client";

import { useSearchParams } from "next/navigation";

/** Status lines for /signin, from the `sent` and `error` query values the sign-in routes redirect with. Fixed text only: nothing from the URL is shown. */
export const SIGNIN_MESSAGES: Record<string, string> = {
  sent: "Check your email. If that address can sign in, a link is on its way. It works once, for 15 minutes.",
  invalid_email: "Enter a valid email address.",
  try_later: "Too many tries. Wait a few minutes and try again.",
  unavailable: "Sign-in is not available right now. Try again in a moment.",
  link_invalid: "That link has expired or was already used. Ask for a new one.",
};

const field = "min-h-11 w-full rounded-md border border-line bg-white px-3 text-base text-body focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-azure";
export const buttonClass = "inline-flex min-h-11 items-center justify-center rounded-md bg-azure px-4 text-sm font-medium text-white hover:bg-azure-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-azure";

export function SigninForm() {
  const q = useSearchParams();
  const status = q.get("sent") === "1" ? "sent" : (q.get("error") ?? "");
  const message = SIGNIN_MESSAGES[status];
  const next = q.get("next") ?? "";
  return (
    <form method="post" action="/api/auth/magic" className="flex flex-col gap-3">
      {message ? <p role="status" className={status === "sent" ? "text-sm text-success" : "text-sm text-danger"}>{message}</p> : null}
      <label htmlFor="signin-email" className="text-sm font-medium text-body">Email</label>
      <input id="signin-email" name="email" type="email" autoComplete="email" required maxLength={254} className={field} />
      <input type="hidden" name="next" value={next.slice(0, 200)} />
      <button type="submit" className={buttonClass}>Email me a sign-in link</button>
    </form>
  );
}
