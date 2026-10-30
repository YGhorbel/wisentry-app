import Image from "next/image";
import { CtaButtons } from "./CtaButtons";
import { PhoneMock } from "./PhoneMock";

export function FinalCta() {
  return (
    <section className="lp-section lp-on-azure lp-final" id="final-cta" aria-labelledby="final-title">
      <div className="container">
        <div className="lp-logo">
          <Image src="/brand/wisentry-logo-white-mono.svg" alt="Wisentry" width={140} height={32} className="lp-logo-img" unoptimized />
        </div>
        <h2 id="final-title">Start with the people already looking for you.</h2>
        <CtaButtons onAzure />
      </div>
      <PhoneMock className="lp-final-phone" />
    </section>
  );
}
