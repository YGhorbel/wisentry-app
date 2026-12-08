"use client";

import Link from "next/link";
import { useState } from "react";
import { BRAND, COMPETITORS, MODELS, PROMPTS } from "@/lib/dashboard/data";
import { sectionHref } from "@/lib/dashboard/sections";
import { PageHeader, Panel } from "./chrome";
import type { PageWatchView, Sourced } from "@/lib/dashboard/source/types";
import { WatchedPages, type WatchActions } from "./watched-pages";
import { CrawlCapSetting } from "./crawl-cap-setting";

type BrandProps = {
  /** Q5: the crawl page cap setting. `save` is given on live data only; left out, edits stay in this tab. */
  crawlCap?: { value: number | null; save?: (patch: { crawlPageCap: number | null }) => Promise<{ ok: boolean }> };
};

export function BrandSettings({ crawlCap }: BrandProps = {}) {
  const [name, setName] = useState(BRAND.name);
  const [website, setWebsite] = useState(BRAND.website);
  const [description, setDescription] = useState(BRAND.description);
  return (
    <>
      <PageHeader title="Brand" subtitle="How this brand is named in the dashboard." />
      <Note />
      <Panel>
        <form className="grid max-w-xl gap-4" onSubmit={(e) => e.preventDefault()}>
          <Field label="Name" value={name} onChange={setName} />
          <Field label="Website" value={website} onChange={setWebsite} />
          <label className="grid gap-1 text-sm">
            Description
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} className="rounded-lg border border-border px-2 py-1.5" />
          </label>
          <p className="text-xs text-muted-foreground">Organization · {BRAND.org}</p>
        </form>
      </Panel>
      <CrawlCapSetting value={crawlCap?.value ?? null} {...(crawlCap?.save ? { save: crawlCap.save } : {})} />
    </>
  );
}

type CompetitorsProps = {
  pageWatches?: Sourced<PageWatchView>;
  /** Competitors with their entity ids (live only). Feeds the Add dialog and the names on each watch. */
  competitors?: { id: string; name: string }[];
  /** The page-watch writes. Left out, the list is read-only. */
  watchActions?: WatchActions;
};

export function CompetitorsSettings({ pageWatches, competitors, watchActions }: CompetitorsProps = {}) {
  return (
    <>
      <PageHeader title="Competitors" subtitle="Companies counted against you in share of voice and the landscape." />
      <Note />
      <Panel>
        <ul className="divide-y divide-line">
          {COMPETITORS.map((company) => (
            <li key={company.domain} className="flex items-center justify-between py-3 text-sm">
              <span className="font-medium">{company.name}</span>
              <span className="text-muted-foreground">{company.domain}</span>
            </li>
          ))}
        </ul>
      </Panel>
      <WatchedPages
        value={pageWatches}
        {...(competitors ? { competitors, names: Object.fromEntries(competitors.map((c) => [c.id, c.name])) } : {})}
        {...(watchActions ? { actions: watchActions } : {})}
      />
    </>
  );
}

export function PromptsSettings() {
  const [enabled, setEnabled] = useState(() => Object.fromEntries(PROMPTS.map((prompt) => [prompt.id, prompt.enabled])));
  return (
    <>
      <PageHeader title="Prompts" subtitle="Questions the sample run evaluates." />
      <Note />
      <p className="mb-3 text-sm">
        <Link
          href={sectionHref("searches", "prompt-research")}
          className="inline-flex min-h-11 items-center underline hover:text-foreground"
        >
          Suggested by research
        </Link>{" "}
        <span className="text-muted-foreground">Questions ranked by Search Console signal, in Searches.</span>
      </p>
      <Panel>
        <ul className="divide-y divide-line">
          {PROMPTS.map((prompt) => (
            <li key={prompt.id} className="flex items-center gap-3 py-3">
              <button
                type="button"
                role="switch"
                aria-checked={enabled[prompt.id]}
                aria-label={`Track prompt: ${prompt.text}`}
                onClick={() => setEnabled((current) => ({ ...current, [prompt.id]: !current[prompt.id] }))}
                className={`relative h-5 w-9 rounded-full after:absolute after:-inset-x-1 after:-inset-y-3 after:content-[''] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${enabled[prompt.id] ? "bg-azure" : "bg-line"}`}
              >
                <span className={`absolute top-0.5 size-4 rounded-full bg-white ${enabled[prompt.id] ? "left-4" : "left-0.5"}`} />
              </button>
              <span className="min-w-0 flex-1 text-sm">{prompt.text}</span>
              <Link
                href={sectionHref("mentions", "visibility", prompt.id)}
                className="text-xs text-muted-foreground hover:text-foreground hover:underline"
              >
                Open
              </Link>
              <span className="text-xs capitalize text-muted-foreground">{prompt.tags[0]}</span>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}

export function LlmsSettings() {
  const [on, setOn] = useState(() => Object.fromEntries(MODELS.map((model) => [model.id, true])));
  return (
    <>
      <PageHeader title="LLMs" subtitle="Models included in the sample." />
      <Note />
      <Panel>
        <ul className="divide-y divide-line">
          {MODELS.map((model) => (
            <li key={model.id} className="flex items-center justify-between py-3 text-sm">
              <span className="font-medium">{model.label}</span>
              <button
                type="button"
                role="switch"
                aria-checked={on[model.id]}
                aria-label={`Include ${model.label}`}
                onClick={() => setOn((current) => ({ ...current, [model.id]: !current[model.id] }))}
                className={`relative h-5 w-9 rounded-full after:absolute after:-inset-x-1 after:-inset-y-3 after:content-[''] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${on[model.id] ? "bg-azure" : "bg-line"}`}
              >
                <span className={`absolute top-0.5 size-4 rounded-full bg-white ${on[model.id] ? "left-4" : "left-0.5"}`} />
              </button>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}

function Note() {
  return <p className="text-sm text-muted-foreground">Sample data. Edits stay in this tab and are not saved.</p>;
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="grid gap-1 text-sm">
      {label}
      <input value={value} onChange={(e) => onChange(e.target.value)} className="h-9 rounded-lg border border-border px-2" />
    </label>
  );
}
