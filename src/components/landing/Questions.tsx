const QUESTIONS = [
  {
    title: "Where are my customers?",
    body: "The platforms, communities, countries and languages where people already talk about the problem you solve.",
  },
  {
    title: "What do they need?",
    body: "The problems, objections and unmet needs they describe in their own words.",
  },
  {
    title: "What should I test next?",
    body: "Segments worth talking to and go-to-market experiments worth running, each framed as a hypothesis.",
  },
];

export function Questions() {
  return (
    <section className="lp-section lp-bg-mist" aria-labelledby="questions-title">
      <div className="container">
        <div className="lp-sec-head">
          <p className="lp-eyebrow">Three questions</p>
          <h2 id="questions-title">What a founder needs to know before the next experiment.</h2>
        </div>
        <ol className="lp-qs">
          {QUESTIONS.map((q, i) => (
            <li className="lp-q lp-rise" key={q.title}>
              <span className="lp-q-n" aria-hidden="true">{i + 1}</span>
              <h3>{q.title}</h3>
              <p>{q.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
