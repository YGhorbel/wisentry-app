import type { CSSProperties } from "react";
import { Icon } from "@/components/ui/Icon";
import { Section } from "@/components/ui/Section";

const PLATFORMS = [["Platform A", "84%", "#5aa2ff"], ["Platform B", "60%", "#a78bfa"], ["Platform C", "36%", "#f472b6"]] as const;
const COUNTRIES = [["Country A", "76%", "#34d399"], ["Country B", "50%", "#fbbf24"], ["Country C", "28%", "#22d3ee"]] as const;

function Bars({ label, rows }: { label: string; rows: readonly (readonly [string, string, string])[] }) {
  return (
    <div className="bars" role="img" aria-label={`Sample illustrative bars for ${rows.map((r) => r[0]).join(", ")} (${label}). No real values.`}>
      {rows.map(([name, w, c]) => (
        <div className="bar-row" key={name}>
          <span>{name}</span>
          <div className="track"><div className="fill" style={{ "--w": w, "--c": c } as CSSProperties} /></div>
        </div>
      ))}
    </div>
  );
}

const TICKS = ["Social platforms your users are heavily on", "Countries your users are in", "Based on social conversations and interactions"];

export function Where() {
  return (
    <Section tone="white" id="where" titleId="where-title" className="split-wrap">
      <div className="split">
        <div className="sec-head">
          <p className="eyebrow">Feature 01 · Where your users are</p>
          <h2 id="where-title">See the platforms and countries your users are on.</h2>
          <p>Wisentry reads social media conversations and interactions around what you build. It shows the social platforms your users are heavily on, and the countries they are in.</p>
          <ul className="ticks">
            {TICKS.map((t) => (
              <li className="od-row-top" key={t}><Icon name="check" strokeWidth={2.5} /><span className="od-fill">{t}</span></li>
            ))}
          </ul>
        </div>
        <div className="viz" role="group" aria-label="Sample view of platforms and countries, illustrative only">
          <div className="viz-top od-row-top">
            <p className="viz-title od-fill">Where your users are</p>
            <span className="tag-sample od-fixed">Sample</span>
          </div>
          <div className="viz-group"><h3>Platforms</h3><Bars label="platforms" rows={PLATFORMS} /></div>
          <div className="viz-group"><h3>Countries</h3><Bars label="countries" rows={COUNTRIES} /></div>
          <p className="viz-foot"><span className="tag-sample">Sample</span><span className="ph">[PLACEHOLDER: sample data]</span></p>
        </div>
      </div>
    </Section>
  );
}
