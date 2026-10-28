const CASES = [
  {
    title: "Before you build",
    body: "Check whether people already describe the problem, and in what words, before you commit months to a solution.",
  },
  {
    title: "Choosing a first market",
    body: "Compare countries and languages by how much conversation exists, and what gets in the way of adoption.",
  },
  {
    title: "Sharpening your message",
    body: "Write copy that answers the objections people actually raise, not the ones you assume.",
  },
  {
    title: "Picking your first experiments",
    body: "Turn segments and channels into a short list of tests you can run yourself.",
  },
];

export function UseCases() {
  return (
    <section className="lp-section lp-bg-mist" aria-labelledby="cases-title">
      <div className="container">
        <div className="lp-sec-head">
          <p className="lp-eyebrow">Use cases</p>
          <h2 id="cases-title">Built for the decisions founders make early.</h2>
        </div>
        <ul className="lp-cases">
          {CASES.map((c) => (
            <li className="lp-case lp-rise" key={c.title}>
              <h3>{c.title}</h3>
              <p>{c.body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
