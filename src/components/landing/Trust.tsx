import { Wordmark } from "./Wordmark";
import { EvidenceLabel } from "./EvidenceLabel";
import type { EvidenceKind } from "./sample-data";

const CELLS: { kind: EvidenceKind; title: string; body: string }[] = [
  {
    kind: "o",
    title: "Seen in public conversations",
    body: "A pattern found in public posts and comments, shown with its source and date.",
  },
  {
    kind: "i",
    title: "What the AI reads into it",
    body: "A reasoned reading of the signals. Useful, but it can be wrong.",
  },
  {
    kind: "h",
    title: "An idea worth testing",
    body: "A suggested experiment. It is a starting point, not a finding.",
  },
];

export function Trust() {
  return (
    <section className="lp-section lp-dark" id="evidence" aria-labelledby="trust-title">
      <div className="container">
        <div className="lp-sec-head">
          <p className="lp-eyebrow">Evidence and trust</p>
          <h2 id="trust-title">You can always see what is evidence and what is a guess.</h2>
          <p>Every statement in a report carries one of three labels, so you can judge how far to trust it.</p>
        </div>
        <div className="lp-trust-grid">
          {CELLS.map((c) => (
            <article className="lp-tcell" key={c.kind}>
              <EvidenceLabel kind={c.kind} />
              <h3>{c.title}</h3>
              <p>{c.body}</p>
            </article>
          ))}
        </div>
        <ul className="lp-trust-notes">
          <li>
            <b>Uncertainty is shown, not hidden.</b> Weak or thin evidence is marked as such, and gaps are
            called out.
          </li>
          <li>
            <b>Sources and dates are listed.</b> You can check how recent each observed signal is.
          </li>
          <li>
            <b>Public data only.</b> <Wordmark tone="dark" /> works from public conversations. Data sources and coverage will
            be listed here before launch.
          </li>
          <li>
            <b>No guarantees.</b> <Wordmark tone="dark" /> does not predict exact behaviour or promise results. It does not
            run outreach or ads, do SEO, or send email.
          </li>
        </ul>
      </div>
    </section>
  );
}
