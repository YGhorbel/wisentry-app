import type { CSSProperties } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Section, SectionHead } from "@/components/ui/Section";

const CARDS: { name: string; icon: IconName; c: string; on: number }[] = [
  { name: "Reaction A", icon: "thumb", c: "#0a6cff", on: 3 },
  { name: "Reaction B", icon: "help", c: "#7c3aed", on: 2 },
  { name: "Reaction C", icon: "chartLine", c: "#db2777", on: 1 },
];

export function React() {
  return (
    <Section tone="mist" id="react" titleId="react-title">
      <SectionHead eyebrow="Feature 02 · How they will react" titleId="react-title" title="Know how prospective users are likely to react.">
        <p>Wisentry looks at behavioural adoption patterns to show how prospective users are likely to react to your product, before you put it in front of them.</p>
      </SectionHead>
      <ul className="reactions" aria-label="Sample reaction cards, illustrative only">
        {CARDS.map((r) => (
          <li className="react" key={r.name} style={{ "--c": r.c } as CSSProperties}>
            <span className="tile"><Icon name={r.icon} /></span>
            <span className="tag-sample">Sample</span>
            <h3>{r.name}</h3>
            <p><span className="ph">[PLACEHOLDER: reaction label and description]</span></p>
            <div className="meter" aria-hidden="true">
              {[0, 1, 2, 3].map((i) => <span key={i} className={i < r.on ? "on" : ""} />)}
            </div>
            <p className="meter-label">Sample level: {r.on} of 4</p>
          </li>
        ))}
      </ul>
      <p className="react-foot"><span className="tag-sample">Sample</span><span className="ph">[PLACEHOLDER: sample data]</span></p>
    </Section>
  );
}
