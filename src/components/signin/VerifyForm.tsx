"use client";

import { useEffect, useState } from "react";
import { buttonClass } from "./SigninForm";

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
  useEffect(() => {
    const found = readFragment(window.location.hash);
    if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
    setLink(found); // eslint-disable-line react-hooks/set-state-in-effect -- the fragment exists only in the browser, after mount
  }, []);
  if (link === undefined) return <p className="text-sm text-muted">Checking your link…</p>;
  if (link === null) return <p className="text-sm text-danger">This link is not complete. <a href="/signin" className="text-azure-link underline underline-offset-4">Ask for a new one.</a></p>;
  return (
    <form method="post" action="/api/auth/verify" className="flex flex-col gap-3">
      <input type="hidden" name="token" value={link.token} />
      <input type="hidden" name="next" value={link.next} />
      <button type="submit" className={buttonClass}>Sign in to Wisentry</button>
    </form>
  );
}
