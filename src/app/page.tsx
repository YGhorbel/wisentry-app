import type { Metadata } from "next";
import "@/components/landing/landing.css";
import { ExamplePicker } from "@/components/landing/ExamplePicker";
import { Faq } from "@/components/landing/Faq";
import { FinalCta } from "@/components/landing/FinalCta";
import { Hero } from "@/components/landing/Hero";
import { HeroBoxes } from "@/components/landing/HeroBoxes";
import { LandingFooter } from "@/components/landing/LandingFooter";
import { LandingHeader } from "@/components/landing/LandingHeader";
import { Questions } from "@/components/landing/Questions";
import { ReportProvider } from "@/components/landing/ReportContext";
import { RevealObserver } from "@/components/landing/RevealObserver";
import { SampleReport } from "@/components/landing/SampleReport";
import { ScrollPanel } from "@/components/landing/ScrollPanel";
import { Steps } from "@/components/landing/Steps";
import { Trust } from "@/components/landing/Trust";
import { UseCases } from "@/components/landing/UseCases";

const TITLE = "Wisentry — AI market intelligence for founders";
const DESCRIPTION =
  "Discover where your audience gathers, what they need, and which markets are worth testing, using evidence from public conversations.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    siteName: "Wisentry",
    type: "website",
    images: [{ url: "/brand/og-image.png", width: 1200, height: 630, alt: "Wisentry" }],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: ["/brand/og-image.png"],
  },
};

export default function Home() {
  return (
    <div className="lp-root">
      <a className="skip" href="#main">Skip to main content</a>
      <LandingHeader />
      <main id="main">
        <div className="lp-stage">
          <div className="lp-stage-bg">
            <HeroBoxes />
          </div>
          <ReportProvider>
            <Hero />
            <ScrollPanel>
              <SampleReport />
              <ExamplePicker />
              <Questions />
              <Steps />
              <UseCases />
              <Trust />
              <Faq />
              <FinalCta />
            </ScrollPanel>
          </ReportProvider>
        </div>
      </main>
      <LandingFooter />
      <RevealObserver />
    </div>
  );
}
