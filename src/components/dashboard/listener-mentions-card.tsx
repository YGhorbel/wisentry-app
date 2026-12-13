"use client";

import type { ListenerMention, ListenerMentionsView, Sourced } from "@/lib/dashboard/source/types";
import { shortDay } from "@/lib/dashboard/monitor-view";
import { SourcedState } from "./sourced-state";

const SOURCE_LABEL: Record<string, string> = { "linkup:forum": "Forum", "linkup:review": "Review", "linkup:news": "News" };
const LABEL: Record<NonNullable<ListenerMention["label"]>, string | null> = {
  request: "Request", complaint: "Complaint", switching: "Switching", question: "Question", other: null,
};
const MAX = 8;

const sourceLabel = (s: string) => SOURCE_LABEL[s] ?? s.split(":").at(-1)!.replace(/^./, (c) => c.toUpperCase());
const HTTP = /^https?:\/\//i;

const PENDING = { no_data: { title: "No data yet", hint: "Posts show up here after the Listener has run for your project." } };
const BRAND = { label: "Open brand settings", href: "/dashboard/settings/brand" };

/** The Listener's newest public posts (A6), live board only. Title, where and when: no post text, no author. */
export function ListenerMentionsCard({ value }: { value: Sourced<ListenerMentionsView> }) {
  return (
    <section aria-labelledby="listener-heading" className="min-w-0 max-w-full rounded-xl border border-slate-200 bg-white p-4">
      <h2 id="listener-heading" className="text-base font-semibold">
        Listener mentions
      </h2>
      <SourcedState value={value} emptyTitles={PENDING} emptyActions={{ no_data: BRAND }}>
        {(data) => (
          <ul className="mt-3 flex flex-col gap-3">
            {data.mentions.filter((m) => HTTP.test(m.url)).slice(0, MAX).map((m) => {
              const label = m.label ? LABEL[m.label] : null;
              return (
                <li key={m.id} className="flex min-w-0 flex-col gap-1 text-sm">
                  <a href={m.url} target="_blank" rel="noopener noreferrer nofollow" className="break-words font-medium underline-offset-2 hover:underline">
                    {m.title}
                  </a>
                  <span className="break-words text-(--app-text-muted)">
                    {sourceLabel(m.source)}
                    {m.community ? ` · ${m.community}` : ""}
                    {` · ${shortDay(m.postedAt ?? m.firstSeenAt)}`}
                    {label ? ` · ${label}` : ""}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </SourcedState>
    </section>
  );
}
