"use client";

import { useEffect } from "react";

/**
 * Sheets, dialogs, menus and tooltips portal into <body>, outside the app layout wrapper. While an app layout is
 * mounted, this puts the same font and `app` token classes on <body> so those portals use the app fonts and tokens
 * too, and removes them on leave so a client navigation back to the landing restores its fonts and tokens. Renders nothing.
 */
export function BodyFontClasses({ classes }: { classes: readonly string[] }) {
  useEffect(() => {
    const body = document.body;
    const added = classes.filter((c) => !body.classList.contains(c));
    body.classList.add(...added);
    return () => body.classList.remove(...added);
  }, [classes]);
  return null;
}
