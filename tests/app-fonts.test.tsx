import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement, ReactNode } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import RootLayout from "@/app/layout";
import Home from "@/app/page";
import StudioLayout from "@/app/studio/layout";
import DashboardLayout from "@/app/dashboard/layout";
import OnboardingLayout from "@/app/onboarding/layout";
import SigninLayout from "@/app/signin/layout";
import { appMono, appSans } from "@/app/app-fonts";
import { AppFontScope } from "@/components/app/AppFontScope";

vi.mock("server-only", () => ({}));

// The font loaders are mocked in tests/setup/next-font.ts: `variable` is `font-variable-<Family>`.
const GEIST = "font-variable-Geist";
const GEIST_MONO = "font-variable-Geist_Mono";
const css = (file: string) => readFileSync(join(process.cwd(), file), "utf8");

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
  window.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() { return []; }
  } as unknown as typeof IntersectionObserver;
});

afterEach(cleanup);

describe("landing keeps the brand fonts", () => {
  it("the root layout loads Space Grotesk, Inter and JetBrains Mono and no Geist", () => {
    const html = RootLayout({ children: null }) as ReactElement<{ className: string }>;
    expect(html.type).toBe("html");
    const classes = html.props.className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["font-variable-Space_Grotesk", "font-variable-Inter", "font-variable-JetBrains_Mono"]));
    expect(html.props.className).not.toMatch(/Geist/);
  });

  it("the global font tokens still point at the brand fonts", () => {
    const globals = css("src/app/globals.css");
    expect(globals).toMatch(/--font-display: var\(--font-space-grotesk\)/);
    expect(globals).toMatch(/--font-sans: var\(--font-inter\)/);
    expect(globals).toMatch(/--font-mono: var\(--font-jetbrains-mono\)/);
    expect(globals).not.toMatch(/geist|--font-app-/i);
  });

  it("the landing page renders no app font scope", () => {
    render(<Home />);
    expect(document.querySelector(".app-fonts")).toBeNull();
    expect(document.body.className).not.toMatch(/app-fonts|Geist/);
  });
});

describe("app routes use Geist and Geist Mono", () => {
  it("loads Geist and Geist Mono through next/font with their own variables", () => {
    const sans = appSans as unknown as { options: Record<string, unknown> };
    const mono = appMono as unknown as { options: Record<string, unknown> };
    expect(sans.options).toMatchObject({ variable: "--font-app-sans", subsets: ["latin"], display: "swap" });
    expect(mono.options).toMatchObject({ variable: "--font-app-mono", subsets: ["latin"], display: "swap" });
  });

  it("the app scope maps the sans, display and mono tokens to Geist", () => {
    const scope = css("src/components/app/app-fonts.css");
    expect(scope).toMatch(/\.app-fonts\s*{[^}]*--font-sans: var\(--font-app-sans\)/);
    expect(scope).toMatch(/\.app-fonts\s*{[^}]*--font-display: var\(--font-app-sans\)/);
    expect(scope).toMatch(/\.app-fonts\s*{[^}]*--font-mono: var\(--font-app-mono\)/);
    expect(scope).toMatch(/\.app-fonts\s*{[^}]*font-family: var\(--font-sans\)/);
  });

  it("wraps app content in the Geist font scope", () => {
    render(<AppFontScope><p>inside</p></AppFontScope>);
    const scope = screen.getByText("inside").closest(".app-fonts");
    expect(scope).not.toBeNull();
    expect(scope!.className.split(/\s+/)).toEqual(expect.arrayContaining([GEIST, GEIST_MONO]));
  });

  it("puts the scope on <body> while mounted, so portals (sheets, dialogs, menus) use Geist too", () => {
    const view = render(<AppFontScope><p>inside</p></AppFontScope>);
    expect(document.body.classList.contains("app-fonts")).toBe(true);
    expect(document.body.classList.contains(GEIST)).toBe(true);
    expect(document.body.classList.contains(GEIST_MONO)).toBe(true);
    view.unmount();
    expect(document.body.className).not.toMatch(/app-fonts|Geist/);
  });

  it.each([
    ["studio", StudioLayout],
    ["dashboard", DashboardLayout],
    ["onboarding", OnboardingLayout],
    ["signin", SigninLayout],
  ] as const)("the %s layout renders inside the app font scope", (_name, Layout) => {
    const el = (Layout as (p: { children: ReactNode }) => ReactElement)({ children: <p>page</p> });
    expect(el.type).toBe(AppFontScope);
  });
});
