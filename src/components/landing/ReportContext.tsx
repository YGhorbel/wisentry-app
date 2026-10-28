"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import {
  CATEGORIES,
  OBJECTIVES,
  type CategoryId,
  type ObjectiveId,
  type TabId,
} from "./sample-data";

interface ReportState {
  cat: CategoryId;
  obj: ObjectiveId;
  tab: TabId;
  seg: string;
  /** True once the visitor changed category or objective (drives the status line). */
  announced: boolean;
  setCat: (c: CategoryId) => void;
  setObj: (o: ObjectiveId) => void;
  setTab: (t: TabId) => void;
  setSeg: (id: string) => void;
}

const Ctx = createContext<ReportState | null>(null);

export function ReportProvider({ children }: { children: ReactNode }) {
  const [cat, setCatState] = useState<CategoryId>("fitness");
  const [obj, setObjState] = useState<ObjectiveId>("audience");
  const [tab, setTab] = useState<TabId>("audience");
  const [seg, setSeg] = useState<string>(CATEGORIES.fitness.segments[0].id);
  const [announced, setAnnounced] = useState(false);

  const setCat = useCallback((c: CategoryId) => {
    setCatState(c);
    setSeg(CATEGORIES[c].segments[0].id);
    setAnnounced(true);
  }, []);
  const setObj = useCallback((o: ObjectiveId) => {
    setObjState(o);
    setTab(OBJECTIVES[o].tab);
    setAnnounced(true);
  }, []);

  const value = useMemo(
    () => ({ cat, obj, tab, seg, announced, setCat, setObj, setTab, setSeg }),
    [cat, obj, tab, seg, announced, setCat, setObj],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useReport(): ReportState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useReport must be used inside ReportProvider");
  return v;
}
