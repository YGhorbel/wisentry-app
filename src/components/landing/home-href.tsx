"use client";

import { createContext, useCallback, useContext, type ReactNode } from "react";

/** Prefix for in-page anchors ("#sources"). Empty on the home page, "/" on other pages so the anchors point back home. */
const HomeBaseContext = createContext("");

export function HomeBaseProvider({ base, children }: { base: string; children: ReactNode }) {
  return <HomeBaseContext.Provider value={base}>{children}</HomeBaseContext.Provider>;
}

/** Returns a resolver that turns "#anchor" into "/#anchor" off the home page; other hrefs pass through. */
export function useHomeHref() {
  const base = useContext(HomeBaseContext);
  return useCallback((href: string) => (base && href.startsWith("#") ? `${base}${href}` : href), [base]);
}
