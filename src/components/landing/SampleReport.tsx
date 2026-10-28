"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "@/components/ui/Icon";
import { track } from "@/lib/track";
import { EvidenceLabel } from "./EvidenceLabel";
import { useReport } from "./ReportContext";
import {
  CATEGORIES,
  OBJECTIVES,
  TABS,
  type Category,
  type Entry,
  type TabId,
} from "./sample-data";

function EntryItem({ entry }: { entry: Entry }) {
  return (
    <li className="lp-entry">
      <div className="lp-entry-top">
        <EvidenceLabel kind={entry.kind} />
        {entry.strength && (
          <span className="lp-sig">Illustrative: {entry.strength.toLowerCase()} signal</span>
        )}
      </div>
      <h4>{entry.title}</h4>
      <p>{entry.body}</p>
      {entry.kind === "o" && <p className="lp-meta">[SAMPLE source] · [SAMPLE date]</p>}
    </li>
  );
}

function AudiencePanel({ cat, segId, onSelect }: { cat: Category; segId: string; onSelect: (id: string) => void }) {
  const seg = cat.segments.find((s) => s.id === segId) ?? cat.segments[0];
  return (
    <div className="lp-audience">
      <div className="lp-segs" role="group" aria-label="Audience segments">
        {cat.segments.map((s) => (
          <button
            key={s.id}
            className="lp-seg"
            type="button"
            aria-pressed={s.id === seg.id}
            onClick={() => onSelect(s.id)}
          >
            <b>{s.name}</b>
            <Icon name="check" strokeWidth={3} />
            <span>{s.line}</span>
          </button>
        ))}
      </div>
      <div className="lp-detail" aria-live="polite">
        <h3>{seg.name}</h3>
        <p className="lp-detail-lead">{seg.line}</p>
        <div className="lp-dsec">
          <h4>Traits</h4>
          <ul className="lp-dots">
            {seg.traits.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
        <div className="lp-dsec">
          <h4>Evidence</h4>
          <ul className="lp-entries">
            {(["o", "i", "h"] as const).map((kind, i) => (
              <li className="lp-entry" key={kind}>
                <div className="lp-entry-top">
                  <EvidenceLabel kind={kind} />
                </div>
                <p>{seg.evidence[i]}</p>
                {kind === "o" && <p className="lp-meta">[SAMPLE source] · [SAMPLE date]</p>}
              </li>
            ))}
          </ul>
        </div>
        <div className="lp-dsec">
          <h4>Next steps</h4>
          <ol className="lp-steps-list">
            {seg.next.map((n) => (
              <li key={n}>
                <span>{n}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}

function rowsFor(cat: Category, tab: Exclude<TabId, "audience">): Entry[] {
  return cat[tab];
}

export function SampleReport() {
  const { cat: catId, obj, tab, seg, setTab, setSeg } = useReport();
  const cat = CATEGORIES[catId];
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  const visited = useRef(new Set<TabId>());
  const completed = useRef(false);

  const measure = () => {
    const el = listRef.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setEdge((e) => (e.left === left && e.right === right ? e : { left, right }));
  };
  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  useEffect(() => {
    visited.current.add(tab);
    if (!completed.current && visited.current.size === TABS.length) {
      completed.current = true;
      track("report_preview_completed");
    }
  }, [tab]);

  const select = (i: number, focus: boolean) => {
    setTab(TABS[i].id);
    const el = tabRefs.current[i];
    if (focus) el?.focus();
    el?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  };

  const onKeyDown = (e: KeyboardEvent, i: number) => {
    const n = TABS.length;
    let next: number | null = null;
    if (e.key === "ArrowRight") next = (i + 1) % n;
    else if (e.key === "ArrowLeft") next = (i - 1 + n) % n;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = n - 1;
    if (next === null) return;
    e.preventDefault();
    select(next, true);
  };

  const active = TABS.find((t) => t.id === tab) ?? TABS[0];

  return (
    <section className="lp-section lp-bg-mist" id="sample-report" aria-labelledby="report-title">
      <div className="container">
        <div className="lp-sec-head lp-sec-head-center">
          <h2 id="report-title" tabIndex={-1}>
            <span className="lp-line lp-line-1">
              Skip the{" "}
              <mark className="lp-mark">months</mark>
            </span>
            <span className="lp-line lp-line-2">of chasing. Go where</span>
            <span className="lp-line lp-line-3">your customers already are.</span>
          </h2>
          <p>
            Instead of guessing which channel to try, see where people already discuss your problem, what
            they say about it, and which market is worth a small test. Every finding comes with a source and
            a date.
          </p>
        </div>

        <article className="lp-paper lp-doc" aria-labelledby="doc-title">
          <div className="lp-doc-head">
            <div>
              <p className="lp-doc-kicker">Market intelligence brief</p>
              <p className="lp-doc-title" id="doc-title">Example startup</p>
            </div>
            <span className="lp-tag-sample">Sample · illustrative</span>
          </div>
          <p className="lp-report-ctx">
            Example startup: <strong>{cat.example}</strong>. Objective: <strong>{OBJECTIVES[obj].name}</strong>.{" "}
            {OBJECTIVES[obj].hint}
          </p>

          <div className="lp-tabwrap" data-left={edge.left} data-right={edge.right}>
            <div
              className="lp-tablist"
              role="tablist"
              aria-label="Report sections"
              ref={listRef}
              onScroll={measure}
            >
              {TABS.map((t, i) => (
                <button
                  key={t.id}
                  ref={(el) => {
                    tabRefs.current[i] = el;
                  }}
                  className="lp-tab"
                  type="button"
                  role="tab"
                  id={`tab-${t.id}`}
                  aria-controls="tabpanel"
                  aria-selected={tab === t.id}
                  tabIndex={tab === t.id ? 0 : -1}
                  onClick={() => select(i, false)}
                  onKeyDown={(e) => onKeyDown(e, i)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <div className="lp-tabpanel" id="tabpanel" role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={0}>
            <p className="lp-panel-intro">{active.intro}</p>
            {tab === "audience" ? (
              <AudiencePanel cat={cat} segId={seg} onSelect={setSeg} />
            ) : (
              <ul className="lp-entries">
                {rowsFor(cat, tab).map((e) => (
                  <EntryItem key={e.title} entry={e} />
                ))}
              </ul>
            )}
          </div>

          <ul className="lp-legend" aria-label="How to read the labels">
            <li>
              <EvidenceLabel kind="o" />
              Something seen in public conversations.
            </li>
            <li>
              <EvidenceLabel kind="i" />
              What the AI reads into those signals.
            </li>
            <li>
              <EvidenceLabel kind="h" />
              An idea to test, not a finding.
            </li>
          </ul>
        </article>
      </div>
    </section>
  );
}
