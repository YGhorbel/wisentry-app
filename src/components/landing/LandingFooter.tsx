
import Image from "next/image";
import { Wordmark } from "./Wordmark";

const LINKS = [
  { href: "#how-it-works", label: "How it works" },
  { href: "#sample-report", label: "Sample report" },
  { href: "#examples", label: "Examples" },
  { href: "#faq", label: "FAQ" },
];

export function LandingFooter() {
  return (
    <footer className="lp-site-footer lp-dark">
      <div className="container">
        <div className="lp-foot-grid">
          <div className="lp-foot-brand">
            <a href="#hero" aria-label="Wisentry home">
              <Image src="/brand/wisentry-logo-white.svg" alt="" width={140} height={32} className="lp-logo-img" unoptimized />
            </a>
            <p>Evidence-grounded market intelligence for B2C founders.</p>
          </div>
          <nav className="lp-foot-cols" aria-label="Footer">
            <div>
              <p className="lp-foot-title">On this page</p>
              <ul>
                {LINKS.map((l) => (
                  <li key={l.href}>
                    <a href={l.href}>{l.label}</a>
                  </li>
                ))}
              </ul>
            </div>
          </nav>
        </div>
        <p className="lp-copy">© <Wordmark tone="dark" /></p>
      </div>
    </footer>
  );
}
