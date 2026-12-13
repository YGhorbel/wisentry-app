"use client";

import { useState } from "react";
import { OPPORTUNITIES } from "@/lib/dashboard/content";
import { cn } from "@/lib/utils";
import { PageHeader, Panel } from "./chrome";

const GROUPS = ["Creation", "Existing content", "Outreach", "Social"] as const;

export function OpportunitiesView({
  embedded = false,
  opportunities = OPPORTUNITIES,
  isSample = true,
  unavailable,
}: {
  embedded?: boolean;
  promptId?: string | null;
  opportunities?: typeof OPPORTUNITIES;
  isSample?: boolean;
  /** Live source is not ready: show a short note, never the sample items. */
  unavailable?: "loading" | "error";
}) {
  const empty = !isSample && opportunities.items.length === 0;
  return (
    <>
      {!embedded ? (
        <PageHeader
          title="Opportunities"
          subtitle="What to create, pitch, and seed so more AI answers cite you."
          info={
            unavailable
              ? undefined
              : isSample
                ? "Sample data. Written from the sample citation picture. Not generated live."
                : "Written from your live citation picture."
          }
        />
      ) : null}
      {unavailable ? (
        <Panel>
          <p data-testid="unavailable-note" className="text-sm text-muted-foreground">
            {unavailable === "loading" ? "Loading opportunities." : "Opportunities are unavailable right now."}
          </p>
        </Panel>
      ) : empty ? (
        <Panel>
          <p className="text-sm text-muted-foreground">
            No opportunities yet. They appear once groundedness checks pass.
          </p>
        </Panel>
      ) : (
        <>
          {isSample ? (
            <p className="text-sm text-muted-foreground">
              Last evaluated November 9, 2026 · grounded in {opportunities.citationTotal.toLocaleString()} citations
            </p>
          ) : null}
          <Panel title="Summary">
            <div className="space-y-2 text-sm">
              {opportunities.summary.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          </Panel>
        </>
      )}
      {(unavailable ? [] : GROUPS).map((group) => {
        const items = opportunities.items.filter((item) => item.category === group);
        if (items.length === 0) return null;
        return (
          <section key={group} className="space-y-3">
            <h2 className="text-lg font-semibold">{group}</h2>
            {items.map((item) => (
              <OpportunityCard key={item.title} item={item} />
            ))}
          </section>
        );
      })}
    </>
  );
}

function OpportunityCard({ item }: { item: (typeof OPPORTUNITIES.items)[number] }) {
  const [tab, setTab] = useState<"prompts" | "yours" | "theirs" | null>(null);
  const tabs = [
    { key: "prompts" as const, label: "Prompts", rows: item.prompts },
    { key: "yours" as const, label: "Your citations", rows: item.yours },
    { key: "theirs" as const, label: "Competitor citations", rows: item.theirs },
  ];
  return (
    <Panel>
      <h3 className="text-base font-semibold">{item.title}</h3>
      <p className="mt-2 text-sm">{item.why}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {tabs.map((entry) => (
          <button
            key={entry.key}
            type="button"
            onClick={() => setTab(tab === entry.key ? null : entry.key)}
            className={cn("rounded-full px-3 py-1 text-xs", tab === entry.key ? "bg-foreground text-background" : "bg-(--app-sidebar)")}
          >
            {entry.label} · {entry.rows.length}
          </button>
        ))}
      </div>
      {tab && (
        <div className="mt-3 rounded-lg bg-(--app-sidebar) p-3 text-sm">
          {(tabs.find((entry) => entry.key === tab)?.rows.length ?? 0) === 0 ? (
            <p className="text-muted-foreground">None in the sample.</p>
          ) : (
            tabs.find((entry) => entry.key === tab)?.rows.map((row) => <p key={row}>{row}</p>)
          )}
        </div>
      )}
    </Panel>
  );
}
