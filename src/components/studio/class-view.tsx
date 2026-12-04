"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ClassViewSchema, type ClassView } from "@/lib/studio/classes";

/**
 * C5: the project's class view for every Studio page. `ClassViewSync` (mounted once by the Studio layout) reads it from the gateway only
 * when live, so tests and builds never fetch. Until it loads, or outside the provider, the view is null and nothing is filtered.
 */
type Ctx = { view: ClassView | null; setView: (v: ClassView | null) => void };
const ClassViewContext = createContext<Ctx>({ view: null, setView: () => {} });

export function ClassViewProvider({ children, initial = null }: { children: ReactNode; initial?: ClassView | null }) {
  const [view, setView] = useState<ClassView | null>(initial);
  const value = useMemo(() => ({ view, setView }), [view]);
  return <ClassViewContext.Provider value={value}>{children}</ClassViewContext.Provider>;
}

export const useClassView = (): ClassView | null => useContext(ClassViewContext).view;
export const useSetClassView = () => useContext(ClassViewContext).setView;

/** Reads `GET /api/projects/class` once and checks it; a failure keeps the view null (no filter, and the agents side still enforces). */
export async function loadClassView(fetchFn: typeof fetch = fetch): Promise<ClassView | null> {
  try {
    const res = await fetchFn("/api/projects/class", { cache: "no-store" });
    if (!res.ok) return null;
    const parsed = ClassViewSchema.safeParse(await res.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function ClassViewSync({ live }: { live: boolean }) {
  const setView = useSetClassView();
  useEffect(() => {
    if (!live) return;
    let off = false;
    void loadClassView().then((v) => {
      if (!off && v) setView(v);
    });
    return () => {
      off = true;
    };
  }, [live, setView]);
  return null;
}
