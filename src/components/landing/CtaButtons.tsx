import { CtaLink } from "./CtaLink";
import { BOOK_DEMO_IS_EXTERNAL, BOOK_DEMO_URL } from "./cta";

/** Primary "Get started" + secondary "Book a demo". `onAzure` swaps to the white styles for the azure section. */
export function CtaButtons({ onAzure = false }: { onAzure?: boolean }) {
  return (
    <div className="lp-cta-group">
      <CtaLink className={`lp-btn ${onAzure ? "lp-btn-white" : "lp-btn-primary"}`}>Get started</CtaLink>
      <a
        className={`lp-btn ${onAzure ? "lp-btn-outline-white" : "lp-btn-lime"}`}
        href={BOOK_DEMO_URL}
        {...(BOOK_DEMO_IS_EXTERNAL ? { rel: "noopener noreferrer" } : {})}
      >
        Book a demo
      </a>
    </div>
  );
}
