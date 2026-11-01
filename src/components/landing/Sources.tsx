import type { CSSProperties } from "react";
import { PlatformFeed } from "./PlatformFeed";
import { SourcesHub } from "./SourcesHub";

/** A highlighted word whose highlight fills letter by letter as the heading scrolls through the viewport (see `.lp-hl` in
 *  landing.css). Each letter is its own chip, so the fill sweeps left to right; the word is read as one unit. */
export function Highlight({ word, color, base = 0 }: { word: string; color: string; base?: number }) {
  return (
    <mark className="lp-hl" style={{ "--hl": color, "--base": `${base}ms` } as CSSProperties}>
      <span className="sr-only">{word}</span>
      <span aria-hidden="true">
        {Array.from(word).map((ch, i) => (
          <span key={i} className="lp-hl-c" style={{ "--c": i } as CSSProperties}>
            {ch}
          </span>
        ))}
      </span>
    </mark>
  );
}

export function Sources() {
  return (
    <section className="lp-section lp-bg-mist" id="sources" aria-labelledby="sources-title">
      <div className="container">
       <div className="lp-sources">
        <div className="lp-sec-head lp-sources-copy">
          <h2 id="sources-title" className="lp-hl-group" tabIndex={-1}>
            <span className="lp-line lp-line-1">
              Skip the <Highlight word="months" color="var(--ice)" />
            </span>
            <span className="lp-line lp-line-2">of chasing. Go where</span>
            <span className="lp-line lp-line-3">
              your <Highlight word="customers" color="#DDF3A8" base={450} /> already are.
            </span>
          </h2>
          <p>
            Instead of guessing which channel to try, see where people already discuss your problem, what
            they say about it, and which market is worth a small test. Every finding comes with a source and
            a date.
          </p>
        </div>
        <SourcesHub />
       </div>
       <PlatformFeed />
       <h3 className="pf-tagline lp-hl-group">
         <Highlight word="Instantly" color="var(--color-azure)" /> know when someone talks about you or needs what you build.
       </h3>
      </div>
    </section>
  );
}
