import { renderWithWordmark } from "./Wordmark";
import { Icon } from "@/components/ui/Icon";

const ITEMS = [
  {
    q: "Is the live report available?",
    a: "Not yet. This page shows the channels Wisentry reads and how it labels evidence, so you can see the approach before the live report is ready.",
  },
  {
    q: "What if I don't have a website yet?",
    a: 'Choose "No website yet? Describe your startup instead." Add your industry, a short description and the problem you solve. A startup name is optional.',
  },
  {
    q: "Where does the evidence come from?",
    a: "From public conversations. Each observed signal is meant to show its source and date. Specific data sources will be listed before launch.",
  },
  {
    q: "Does Wisentry predict what customers will do?",
    a: "No. It shows what people say in public and suggests what to test. Hypotheses are labelled as hypotheses, and results are never guaranteed.",
  },
  {
    q: "Does Wisentry contact people or run campaigns?",
    a: "No. Wisentry does not run outreach, ads or SEO, and it does not send email. It helps you decide what to test.",
  },
];

export function Faq() {
  return (
    <section className="lp-section lp-bg-white" id="faq" aria-labelledby="faq-title">
      <div className="container">
        <div className="lp-sec-head">
          <p className="lp-eyebrow">FAQ</p>
          <h2 id="faq-title">Questions, answered plainly.</h2>
        </div>
        <div className="lp-faq">
          {ITEMS.map((i) => (
            <details key={i.q}>
              <summary>
                <span>{renderWithWordmark(i.q, "light")}</span>
                <Icon name="chevron" strokeWidth={2.5} />
              </summary>
              <p className="lp-ans">{renderWithWordmark(i.a, "light")}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
