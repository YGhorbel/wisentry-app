"use client";

import dynamic from "next/dynamic";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { track } from "@/lib/track";

// The dialog (and its form components) load on first open so they stay out of the landing bundle.
const WaitlistDialog = dynamic(() => import("./WaitlistDialog").then((m) => m.WaitlistDialog), { ssr: false });

const WaitlistContext = createContext<{ open: () => void }>({ open: () => {} });

export const useWaitlist = () => useContext(WaitlistContext);

/** Owns the single waitlist dialog; every "Start now" button calls `useWaitlist().open()`. */
export function WaitlistProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);

  const show = useCallback(() => {
    track("waitlist_opened");
    setMounted(true);
    setOpen(true);
  }, []);
  const value = useMemo(() => ({ open: show }), [show]);

  return (
    <WaitlistContext.Provider value={value}>
      {children}
      {mounted && <WaitlistDialog open={open} onOpenChange={setOpen} />}
    </WaitlistContext.Provider>
  );
}
