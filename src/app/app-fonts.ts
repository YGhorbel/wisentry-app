import { Geist, Geist_Mono } from "next/font/google";

/**
 * App fonts (Studio, My board, onboarding, sign-in): Geist and Geist Mono, per docs/design-brief.md.
 * Loaded once here and imported only by the app layouts (through AppFontScope), so the landing and
 * content pages never preload them and keep Space Grotesk, Inter and JetBrains Mono.
 */
export const appSans = Geist({
  variable: "--font-app-sans",
  subsets: ["latin"],
  display: "swap",
});

export const appMono = Geist_Mono({
  variable: "--font-app-mono",
  subsets: ["latin"],
  display: "swap",
});

/** Classes that define the Geist variables and switch the font tokens to them (src/components/app/app-fonts.css). */
export const APP_FONT_CLASSES = [appSans.variable, appMono.variable, "app-fonts"] as const;
