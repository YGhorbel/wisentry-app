import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// B2 of the app redesign (issue #246, finding A1 and check 2.5.3): a visible focus on every app element, and the app
// stylesheets carry layout rules only, with the palette coming from app-theme.css.
const root = process.cwd();
const read = (file: string) => readFileSync(join(root, file), "utf8");

const APP_DIRS = [
  "src/components/app",
  "src/components/dashboard",
  "src/components/studio",
  "src/components/onboarding",
  "src/components/signin",
  "src/app/dashboard",
  "src/app/studio",
  "src/app/onboarding",
  "src/app/signin",
];

function cssFiles(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    if (statSync(join(root, rel)).isDirectory()) return cssFiles(rel);
    return rel.endsWith(".css") ? [rel] : [];
  });
}

/** Innermost `selector { declarations }` rules, with comments removed. */
function rules(css: string): { selector: string; body: string }[] {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...clean.matchAll(/([^{}]+){([^{}]*)}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
}

const APP_CSS = APP_DIRS.flatMap(cssFiles);

describe("focus stays visible in the app", () => {
  it("finds the app stylesheets", () => {
    expect(APP_CSS).toEqual(
      expect.arrayContaining(["src/components/app/app-theme.css", "src/components/dashboard/dashboard.css", "src/components/studio/studio.css"]),
    );
  });

  it.each(APP_CSS)("%s never removes the outline without a replacement", (file) => {
    for (const { selector, body } of rules(read(file))) {
      if (!/(^|;|\s)outline\s*:\s*(none|0)\s*(;|$|!)/.test(body)) continue;
      expect(body, `${file}: ${selector}`).toMatch(/box-shadow\s*:\s*(?!none)[^;]+/);
    }
  });

  it("the app tokens draw one focus ring for every element, portals included", () => {
    const focus = rules(read("src/components/app/app-theme.css")).find((r) => r.selector === ".app :focus-visible");
    expect(focus?.body).toMatch(/outline: var\(--app-focus-width\) solid var\(--app-focus\)/);
    expect(focus?.body).toMatch(/outline-offset: var\(--app-focus-offset\)/);
  });
});

describe("the app stylesheets keep layout only", () => {
  it.each(["src/components/dashboard/dashboard.css", "src/components/studio/studio.css"])("%s has no palette of its own", (file) => {
    const css = read(file).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/oklch\(/);
    // No custom properties at all: the shadcn and chart variables come from `.app`.
    expect(css).not.toMatch(/(^|[;{\s])--[\w-]+\s*:/);
  });

  it("the dashboard no longer turns focus off", () => {
    const css = read("src/components/dashboard/dashboard.css");
    expect(css).not.toMatch(/:focus-visible[^{]*{[^}]*outline\s*:\s*none/);
  });

  it("links in the dashboard use the app link role", () => {
    const link = rules(read("src/components/dashboard/dashboard.css")).find((r) => r.selector.startsWith(".dash a.text-link,"));
    expect(link?.body).toMatch(/color: var\(--app-link\)/);
  });

  it("studio keeps its layout rules on the app roles", () => {
    const css = read("src/components/studio/studio.css");
    expect(css).toMatch(/\.studio \.studio-skip\s*{/);
    expect(css).toMatch(/\.studio \.studio-skip:focus\s*{/);
    expect(css).toMatch(/\.studio \.studio-chips\s*{/);
    expect(css).toMatch(/\.studio\s*{[^}]*background: var\(--app-canvas\)/);
    expect(css).toMatch(/\.studio h1\s*{[^}]*color: var\(--app-heading\)/);
  });

  it("studio drops its own reduced-motion rule for the app-wide one", () => {
    expect(read("src/components/studio/studio.css")).not.toMatch(/prefers-reduced-motion/);
  });

  it("onboarding drops its own reduced-motion rule for the app-wide one (B6)", () => {
    expect(read("src/components/onboarding/onboarding.css")).not.toMatch(/prefers-reduced-motion/);
    expect(read("src/components/app/app-theme.css")).toMatch(/prefers-reduced-motion: reduce/);
  });
});
