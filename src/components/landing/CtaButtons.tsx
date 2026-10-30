import { CtaLink } from "./CtaLink";
// LAUNCH: restore with the commented buttons below.
// import { BOOK_DEMO_IS_EXTERNAL, BOOK_DEMO_URL } from "./cta";

/** Pre-launch: a single "Start now" button. `onAzure` swaps to the white styles for the azure section. */
export function CtaButtons({ onAzure = false }: { onAzure?: boolean }) {
  return (
    <div className="lp-cta-group">
      {/* LAUNCH: uncomment "Get started" + "Book a demo" and remove "Start now".
      <CtaLink className={`lp-btn ${onAzure ? "lp-btn-white" : "lp-btn-primary"}`}>Get started</CtaLink>
      <a
        className={`lp-btn ${onAzure ? "lp-btn-outline-white" : "lp-btn-lime"}`}
        href={BOOK_DEMO_URL}
        {...(BOOK_DEMO_IS_EXTERNAL ? { rel: "noopener noreferrer" } : {})}
      >
        Book a demo
      </a>
      */}
      <CtaLink variant={onAzure ? "cta-white" : "cta"} className="w-full sm:w-auto">Start now</CtaLink>
    </div>
  );
}
