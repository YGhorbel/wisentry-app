import { WaitlistProvider } from "@/components/landing/WaitlistProvider";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Inter, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { JsonLd } from "@/components/site/JsonLd";
import { siteJsonLd } from "@/lib/json-ld";
import { SITE_NAME, SITE_URL } from "@/lib/seo";

const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  display: "swap",
});
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
});
const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
});

const DESCRIPTION =
  "Wisentry tells B2C founders where their users are, which platforms and countries, and how they are likely to react, from social media conversations. Free to use.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Wisentry — AI market intelligence for founders",
  description: DESCRIPTION,
  icons: {
    icon: [
      { url: "/brand/favicon.svg", type: "image/svg+xml" },
      { url: "/brand/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/brand/favicon.ico" },
    ],
    apple: "/brand/apple-touch-icon.png",
  },
  openGraph: {
    title: "Wisentry — AI market intelligence for founders",
    description: DESCRIPTION,
    siteName: SITE_NAME,
    images: [{ url: "/brand/og-image.png", width: 1200, height: 630, alt: SITE_NAME }],
  },
  twitter: { card: "summary_large_image", images: ["/brand/og-image.png"] },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${spaceGrotesk.variable} ${inter.variable} ${jetbrainsMono.variable}`}
    >
      <body>
        <JsonLd data={siteJsonLd()} />
        <WaitlistProvider>{children}</WaitlistProvider>
      </body>
    </html>
  );
}
