"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useCallback, useMemo } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/shadcn/tabs";
import { PROMPTS } from "@/lib/dashboard/data";
import {
  parseSectionTab,
  SECTIONS,
  sectionHref,
  sectionInfo,
  type SectionId,
} from "@/lib/dashboard/sections";
import { FilterBar, PageHeader } from "./chrome";

export type SectionContext = {
  tab: string;
  promptId: string | null;
  promptText: string | null;
};

export function SectionFrame({
  section,
  children,
  showFilterBar = true,
  prompts = PROMPTS,
  isSample = true,
}: {
  section: SectionId;
  children: (ctx: SectionContext) => ReactNode;
  showFilterBar?: boolean;
  /** Defaults to true so the "Sample data." note is never lost. Live sections pass false. */
  isSample?: boolean;
  /** Where the scope bar looks up the prompt's title. Live sections pass their own prompts; the default is the sample list. */
  prompts?: readonly { id: string; text: string }[];
}) {
  const def = SECTIONS[section];
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const promptId = params.get("prompt");
  const promptText = useMemo(
    () => (promptId ? (prompts.find((p) => p.id === promptId)?.text ?? null) : null),
    [promptId, prompts],
  );

  const visibleTabs = def.tabs.filter((t) => !t.promptOnly || promptId);
  const requested = parseSectionTab(section, params.get("tab"));
  const tab = visibleTabs.some((t) => t.value === requested) ? requested : def.defaultTab;

  const replaceParams = useCallback(
    (mutate: (sp: URLSearchParams) => void) => {
      const sp = new URLSearchParams(params.toString());
      mutate(sp);
      const qs = sp.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );

  const setTab = (next: string) => {
    replaceParams((sp) => {
      if (next === def.defaultTab) sp.delete("tab");
      else sp.set("tab", next);
    });
  };

  const clearPrompt = () => {
    replaceParams((sp) => {
      sp.delete("prompt");
      const current = sp.get("tab");
      const tabDef = def.tabs.find((t) => t.value === current);
      if (tabDef?.promptOnly) sp.delete("tab");
    });
  };

  return (
    <>
      <PageHeader title={def.title} subtitle={def.subtitle} info={sectionInfo(section, isSample)}>
        {showFilterBar ? <FilterBar /> : null}
      </PageHeader>

      {promptId ? (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-(--app-sidebar) px-3 py-2 text-sm">
          <span className="text-muted-foreground">Scoped to prompt</span>
          <span className="min-w-0 flex-1 truncate font-medium" title={promptText ?? promptId}>
            {promptText ?? promptId}
          </span>
          <button
            type="button"
            onClick={clearPrompt}
            className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-background hover:text-foreground"
          >
            Clear
          </button>
          <Link
            href="/dashboard/settings/prompts"
            className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-background hover:text-foreground"
          >
            All prompts
          </Link>
        </div>
      ) : null}

      {visibleTabs.length > 1 ? (
        // Real tabs (issue #246 B8): Base UI gives the roving tabindex, Left/Right/Home/End and aria-selected; the
        // content sits in the selected tab's tabpanel so aria-controls points at it. Enter or Space selects (manual
        // activation), which writes ?tab=.
        <Tabs value={tab} onValueChange={setTab} className="gap-4">
          <TabsList className="max-w-full flex-wrap justify-start bg-(--app-sidebar) group-data-horizontal/tabs:h-auto">
            {visibleTabs.map((t) => (
              <TabsTrigger key={t.value} value={t.value} className="h-auto text-(--app-text-muted) max-[380px]:text-xs">
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value={tab} className="space-y-4 text-[length:inherit]">
            {children({ tab, promptId, promptText })}
          </TabsContent>
        </Tabs>
      ) : (
        <div className="space-y-4">{children({ tab, promptId, promptText })}</div>
      )}
    </>
  );
}

export function promptSectionLink(section: SectionId, promptId: string, tab?: string) {
  return sectionHref(section, tab, promptId);
}
