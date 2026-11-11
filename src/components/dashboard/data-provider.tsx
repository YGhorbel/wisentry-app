"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { AnswersView, CoreView, MentionsView, SearchesView, SeoView, SettingsView, SourcesView, Sourced } from "@/lib/dashboard/source/types";

/** What a section page loaded on the server, handed to the views. No markup of its own. */
export type DashboardData = {
  core?: Sourced<CoreView>;
  mentions?: Sourced<MentionsView>;
  answers?: Sourced<AnswersView>;
  sources?: Sourced<SourcesView>;
  searches?: Sourced<SearchesView>;
  seo?: Sourced<SeoView>;
  settings?: Sourced<SettingsView>;
};

const Ctx = createContext<DashboardData | null>(null);

export function DashboardDataProvider({ value, children }: { value: DashboardData; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDashboardData(): DashboardData {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDashboardData needs a DashboardDataProvider above it");
  return v;
}
