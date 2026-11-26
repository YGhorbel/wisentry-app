"use client";

import { Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/shadcn/badge";
import { MEMORY_KIND_LABEL, SAMPLE_MEMORY, SAMPLE_USAGE, WatchCountSchema } from "@/lib/studio";
import { SampleBadge } from "./SampleBadge";
import { SpendUsage } from "./SpendUsage";

const card = "flex min-w-0 flex-col gap-3 rounded-xl border border-[#d9e6fa] bg-white p-4";
const note = "text-sm text-[#4a5878]";
/** Fixed UTC format so server and client render the same text. */
const day = (iso: string) => iso.slice(0, 10);

function MemorySection() {
  const [items, setItems] = useState(SAMPLE_MEMORY.items);
  return (
    <section aria-labelledby="mem-h" className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="mem-h" className="text-xl">What Wisentry remembers</h2>
        <SampleBadge />
      </div>
      <p className={note}>[PLACEHOLDER: memory upstream route] These items are examples. Removing one only hides it here; nothing is saved.</p>
      {items.length === 0 ? (
        <p className={note}>Nothing remembered yet.</p>
      ) : (
        <ul aria-label="What Wisentry remembers" className="m-0 flex list-none flex-col gap-2 p-0">
          {items.map((m) => (
            <li key={m.id} className="flex min-w-0 items-start justify-between gap-3 rounded-lg border border-[#d9e6fa] p-3">
              <div className="flex min-w-0 flex-col gap-1">
                <p className="break-words text-[#07122b]">{m.text}</p>
                <p className={note}>
                  <Badge variant="outline" className="mr-2 border-[#d9e6fa] bg-[#eef5ff] text-[#00297a]">{MEMORY_KIND_LABEL[m.kind]}</Badge>
                  <time dateTime={m.savedAt}>{day(m.savedAt)}</time>
                </p>
              </div>
              <button
                type="button"
                aria-label={`Remove ${MEMORY_KIND_LABEL[m.kind].toLowerCase()} saved ${day(m.savedAt)}`}
                onClick={() => setItems((cur) => cur.filter((i) => i.id !== m.id))}
                className="inline-flex min-h-6 min-w-6 shrink-0 items-center justify-center rounded text-[#4a5878] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a6cff]"
              >
                <Trash2Icon aria-hidden className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Live watch count (UI10-L). null means loading or failed: the caller shows the labelled sample value. */
function useWatchCount() {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    (async () => {
      try {
        const res = await fetch("/api/studio/page-watches", { signal: ctl.signal, headers: { accept: "application/json" } });
        if (!res.ok) return;
        const parsed = WatchCountSchema.safeParse(await res.json().catch(() => null));
        if (parsed.success) setCount(parsed.data.count);
      } catch {
        /* keep the sample value */
      }
    })();
    return () => ctl.abort();
  }, []);
  return count;
}

const CAP_NOTE = "[PLACEHOLDER: watch cap, founder decision]";

function UsageSection() {
  const u = SAMPLE_USAGE.usage;
  const live = useWatchCount();
  const stats: [string, string][] = [
    ["Runs this month", String(u.runs)],
    ["Sources read", String(u.sourcesRead)],
    ["Questions asked", String(u.questionsAsked)],
    ["Competitor watches", live === null ? `${u.watchesUsed} of ${u.watchesCap} (sample)` : `${live} watches`],
  ];
  return (
    <section aria-labelledby="use-h" className={card}>
      <h2 id="use-h" className="text-xl">Usage</h2>
      <SpendUsage />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg">Activity</h3>
        <SampleBadge />
      </div>
      <p className={note}>[PLACEHOLDER: usage upstream route] These counts are examples, not your usage, except the watch count, which is read live when available. {CAP_NOTE}</p>
      <dl className="m-0 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {stats.map(([label, value]) => (
          <div key={label} className="min-w-0 rounded-lg border border-[#d9e6fa] p-3">
            <dt className={note}>{label}</dt>
            <dd className="m-0 font-mono text-2xl text-[#07122b]">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function NotificationsSection() {
  return (
    <section aria-labelledby="notif-h" className={card}>
      <h2 id="notif-h" className="text-xl">Notifications</h2>
      <p className={note}>[PLACEHOLDER: notifications settings wait for a founder decision]</p>
      <label className="flex items-center gap-2 text-[#4a5878]">
        <input type="checkbox" disabled /> Weekly digest by email
      </label>
      <label className="flex items-center gap-2 text-[#4a5878]">
        <input type="checkbox" disabled /> Alerts to Slack
      </label>
    </section>
  );
}

/** Studio settings: spend is read live (H22); memory and the activity counts are labelled sample data, no route exists upstream for them yet. */
export function SettingsPage() {
  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-5 px-4 py-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-3xl sm:text-4xl">Settings</h1>
        <p className="text-[#4a5878]">What Wisentry remembers about you, and what you have used.</p>
      </div>
      <MemorySection />
      <UsageSection />
      <NotificationsSection />
    </div>
  );
}
