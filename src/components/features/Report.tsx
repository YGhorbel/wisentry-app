import { Button } from "@/components/ui/Button";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Section, SectionHead } from "@/components/ui/Section";

type Row = { dt: string; icon: IconName; ok: boolean; text: React.ReactNode };
const ph = <span className="ph">[PLACEHOLDER: preview limits]</span>;

const PREVIEW: Row[] = [
  { dt: "Account", icon: "check", ok: true, text: "None needed" },
  { dt: "Intelligence", icon: "minus", ok: false, text: "Very limited" },
  { dt: "Platforms and countries", icon: "minus", ok: false, text: ph },
  { dt: "Likely reactions", icon: "minus", ok: false, text: ph },
];
const FULL: Row[] = [
  { dt: "Account", icon: "check", ok: true, text: "Name, startup name and email. Country optional." },
  { dt: "Intelligence", icon: "check", ok: true, text: "The full report" },
  { dt: "Platforms and countries", icon: "check", ok: true, text: "Included" },
  { dt: "Likely reactions", icon: "check", ok: true, text: "Included" },
];

function Rows({ rows }: { rows: Row[] }) {
  return (
    <dl className="rows">
      {rows.map((r) => (
        <div key={r.dt}>
          <dt>{r.dt}</dt>
          <dd className={r.ok ? "ok" : "lim"}><Icon name={r.icon} strokeWidth={2.5} />{r.text}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Report() {
  return (
    <Section tone="white" titleId="compare-title">
      <SectionHead eyebrow="Preview and report" titleId="compare-title" title="See a preview now. Get the full report with a free account." />
      <div className="compare">
        <article className="plan plan-preview">
          <span className="badge">Limited</span>
          <h3>Instant preview</h3>
          <p className="plan-desc">No account needed.</p>
          <span className="soon">Preview is coming soon</span>
          <Rows rows={PREVIEW} />
          <Button href="/#preview" className="btn-line">Try the free preview</Button>
        </article>
        <article className="plan plan-full">
          <span className="badge">Full</span>
          <h3>Full report</h3>
          <p className="plan-desc">Free with an account.</p>
          <Rows rows={FULL} />
          <Button href="/signup">Create free account</Button>
        </article>
      </div>
    </Section>
  );
}
