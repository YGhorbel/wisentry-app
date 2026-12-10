"use client";

import { MailCheckIcon } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { PendingSubmit } from "@/components/app/auth";
import { ErrorState } from "@/components/app/states";
import { buttonVariants } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";
import { Label } from "@/components/shadcn/label";
import { cn } from "@/lib/utils";

/** Status lines for /signin, from the `sent` and `error` query values the sign-in routes redirect with. Fixed text only: nothing from the URL is shown. */
export const SIGNIN_MESSAGES: Record<string, string> = {
  sent: "Check your email. If that address can sign in, a link is on its way. It works once, for 15 minutes.",
  invalid_email: "Enter a valid email address.",
  try_later: "Too many tries. Wait a few minutes and try again.",
  unavailable: "Sign-in is not available right now. Try again in a moment.",
  link_invalid: "That link has expired or was already used. Ask for a new one.",
};

/** Kept for any older import; the sign-in screens now use the shadcn Button through PendingSubmit. */
export const buttonClass = "inline-flex min-h-11 items-center justify-center rounded-md bg-azure px-4 text-sm font-medium text-white hover:bg-azure-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-azure";

const EMAIL_ID = "signin-email";
const ERROR_ID = "signin-error";
const HINT_ID = "signin-hint";

export function SigninForm() {
  const q = useSearchParams();
  const status = q.get("sent") === "1" ? "sent" : (q.get("error") ?? "");
  const message = SIGNIN_MESSAGES[status];
  if (status === "sent") return <SentState />;
  return <EmailForm error={message ? { code: status, message } : null} next={q.get("next") ?? ""} />;
}

/** Check your email: replaces the form, so the next step is the inbox, with a way back for a mistyped address. */
function SentState() {
  return (
    <div className="flex flex-col gap-4">
      <div
        role="status"
        className="flex items-start gap-3 rounded-(--app-radius-card) border border-(--app-divider) bg-(--app-canvas) p-4 text-base"
      >
        <MailCheckIcon aria-hidden className="mt-0.5 size-5 shrink-0 text-(--app-success)" />
        <p className="min-w-0 break-words">{SIGNIN_MESSAGES.sent}</p>
      </div>
      <Link href="/signin" data-slot="button" className={cn(buttonVariants({ variant: "outline" }), "min-h-11 w-full text-base")}>
        Use a different email
      </Link>
    </div>
  );
}

function EmailForm({ error, next }: { error: { code: string; message: string } | null; next: string }) {
  const emailRef = useRef<HTMLInputElement>(null);
  // After a failed post the page loads again with the alert: move focus to the field, which reads the alert with it.
  const code = error?.code;
  useEffect(() => {
    if (code) emailRef.current?.focus();
  }, [code]);
  const describedBy = error ? `${ERROR_ID} ${HINT_ID}` : HINT_ID;
  return (
    <form method="post" action="/api/auth/magic" className="flex flex-col gap-4">
      {error ? <ErrorState id={ERROR_ID} message={error.message} /> : null}
      <div className="flex flex-col gap-2">
        <Label htmlFor={EMAIL_ID} className="text-base text-(--app-text)">
          Email
        </Label>
        <Input
          ref={emailRef}
          id={EMAIL_ID}
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          required
          maxLength={254}
          aria-describedby={describedBy}
          aria-invalid={error?.code === "invalid_email" || undefined}
          className="h-11 rounded-(--app-radius-control) border-(--app-border-input) bg-(--app-surface) px-3 text-base text-(--app-text) md:text-base"
        />
        <p id={HINT_ID} className="text-sm text-(--app-text-muted)">
          We email you a sign-in link. No password.
        </p>
      </div>
      <input type="hidden" name="next" value={next.slice(0, 200)} />
      <PendingSubmit
        label={error?.code === "link_invalid" ? "Send a new link" : "Email me a sign-in link"}
        pendingLabel="Sending…"
      />
    </form>
  );
}
