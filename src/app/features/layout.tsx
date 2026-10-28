import type { ReactNode } from "react";
import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";

export default function FeaturesLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <a className="skip" href="#main">Skip to main content</a>
      <Header />
      <main id="main">{children}</main>
      <Footer />
    </>
  );
}
