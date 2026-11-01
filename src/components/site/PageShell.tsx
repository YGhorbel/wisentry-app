import type { ReactNode } from "react";
import "@/components/landing/landing.css";
import "./page-shell.css";
import { FinalCta } from "@/components/landing/FinalCta";
import { HomeBaseProvider } from "@/components/landing/home-href";
import { LandingFooter } from "@/components/landing/LandingFooter";
import { LandingHeader } from "@/components/landing/LandingHeader";

/**
 * Shared frame for pages other than home (guides now; use cases, features later):
 * the landing header, the page content, the landing final CTA and footer.
 * Header/CTA "#anchor" links resolve to "/#anchor" here so they lead back to the home sections.
 */
export function PageShell({ children }: { children: ReactNode }) {
  return (
    <div className="lp-root ps-root">
      <a className="skip" href="#main">Skip to main content</a>
      <HomeBaseProvider base="/">
        <LandingHeader />
        <main id="main" className="ps-main">
          {children}
          {/* Same wrapper role as the home ScrollPanel (mist backdrop, contained margins) but static. */}
          <div className="ps-cta">
            <FinalCta />
          </div>
        </main>
        <LandingFooter />
      </HomeBaseProvider>
    </div>
  );
}
