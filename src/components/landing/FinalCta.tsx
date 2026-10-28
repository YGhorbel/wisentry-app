import Image from "next/image";
import { Wordmark } from "./Wordmark";
import { CtaButtons } from "./CtaButtons";

export function FinalCta() {
  return (
    <section className="lp-section lp-on-azure lp-final" id="final-cta" aria-labelledby="final-title">
      <div className="container">
        <div className="lp-logo">
          <Image src="/brand/wisentry-logo-white.svg" alt="Wisentry" width={140} height={32} className="lp-logo-img" unoptimized />
        </div>
        <h2 id="final-title">Find your next customers before you spend months chasing them.</h2>
        <p>
          The live report is not available yet. Explore the sample report to see what a <Wordmark tone="dark" /> brief
          looks like, or book a demo.
        </p>
        <CtaButtons onAzure />
      </div>
    </section>
  );
}
