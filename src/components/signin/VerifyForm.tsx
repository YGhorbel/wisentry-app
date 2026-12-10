"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { PendingSubmit } from "@/components/app/auth";
import { ErrorState } from "@/components/app/states";
import { buttonVariants } from "@/components/shadcn/button";
import { cn } from "@/lib/utils";

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Reads the one-time token from the URL fragment (never sent to a server), then drops it from the address bar. */
export function readFragment(hash: string): { token: string; next: string } | null {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const token = p.get("token") ?? "";
  return TOKEN.test(token) ? { token, next: (p.get("next") ?? "").slice(0, 200) } : null;
}

/**
 * The link in the email opens this page. Signing in takes one click, so a mail scanner that opens links cannot spend the token,
 * and the token reaches the server only in the POST body.
 */
export function VerifyForm() {
  const [link, setLink] = useState<{ token: string; next: string } | null | undefined>(undefined);
  // The first read is kept: dev StrictMode runs this effect twice, and the first run has already cleared the fragment.
  const read = useRef<{ token: string; next: string } | null | undefined>(undefined);
  useEffect(() => {
    if (read.current === undefined) {
      read.current = readFragment(window.location.hash);
      if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
    }
    setLink(read.current); // the fragment exists only in the browser, after mount
  }, []);
  if (link === undefined) {
    return (
      <p role="status" className="text-base text-(--app-text-muted)">
        Checking your link…
      </p>
    );
  }
  if (link === null) {
    return (
      <div className="flex flex-col gap-4">
        <ErrorState message="This link is not complete. Open the newest sign-in email again, or ask for a new link." />
        <Link href="/signin" data-slot="button" className={cn(buttonVariants({ variant: "default" }), "min-h-11 w-full text-base")}>
          Send a new link
        </Link>
      </div>
    );
  }
  return (
    <form method="post" action="/api/auth/verify" className="flex flex-col gap-4">
      <input type="hidden" name="token" value={link.token} />
      <input type="hidden" name="next" value={link.next} />
      <p className="text-base text-(--app-text-muted)">One click signs you in. The link works once.</p>
      <PendingSubmit label="Sign in to Wisentry" pendingLabel="Signing in…" />
    </form>
  );
}
