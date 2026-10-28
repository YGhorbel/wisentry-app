import { renderWithWordmark } from "./Wordmark";
const STEPS = [
  {
    title: "Tell us what you are building",
    body: "Enter your website, or describe your startup in a few lines if you have no site yet.",
  },
  {
    title: "Wisentry reads public conversations",
    body: "It looks for where your audience talks, what they ask for, and where they push back, using public data only.",
  },
  {
    title: "Review the brief, then pick what to test",
    body: "Read the evidence, see what is observed versus inferred, and choose your next experiments.",
  },
];

export function Steps() {
  return (
    <section className="lp-section lp-bg-white" id="how-it-works" aria-labelledby="how-title">
      <div className="container">
        <div className="lp-sec-head">
          <p className="lp-eyebrow">How it works</p>
          <h2 id="how-title">From startup idea to actionable market intelligence</h2>
        </div>
        <ol className="lp-flow">
          {STEPS.map((s, i) => (
            <li className="lp-fstep lp-rise" key={s.title}>
              <span className="lp-n">Step {i + 1}</span>
              <h3>{renderWithWordmark(s.title, "light")}</h3>
              <p>{renderWithWordmark(s.body, "light")}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
