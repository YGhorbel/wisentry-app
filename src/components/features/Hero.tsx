import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";

export function Hero() {
  return (
    <section className="hero dark" aria-labelledby="hero-title">
      <div className="container hero-grid">
        <div>
          <p className="pill">Features</p>
          <h1 id="hero-title">Know where your users are, and how they will react.</h1>
          <p className="hero-sub">
            Wisentry is an intelligence tool for B2C founders. Tell it what you build, and it shows the social platforms and countries your users are on, and how prospective users are likely to react to your product.
          </p>
          <div className="hero-ctas od-cluster">
            <Button href="/#preview">Try the free preview</Button>
            <Button href="#how-it-works" variant="outline">How it works</Button>
          </div>
        </div>
        <ul className="q-list" aria-label="What Wisentry answers">
          <li className="q-item od-row-top">
            <span className="tile"><Icon name="pin" /></span>
            <div className="od-fill"><h2>Where are your users?</h2><p>Platforms and countries.</p></div>
          </li>
          <li className="q-item od-row-top">
            <span className="tile"><Icon name="chat" /></span>
            <div className="od-fill"><h2>How will they react?</h2><p>Likely reactions to your product.</p></div>
          </li>
        </ul>
      </div>
    </section>
  );
}
