import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AppFontScope } from "@/components/app/AppFontScope";

// B1 of the app redesign (issue #246, sections 2.3 and 2.6): one set of --app-* roles on the brand tokens, scoped to `.app`.
const read = (file: string) => readFileSync(join(process.cwd(), file), "utf8");
const theme = read("src/components/app/app-theme.css");
const globals = read("src/app/globals.css");

/** The declarations inside the first `.app { ... }` rule. */
function appBlock(): Map<string, string> {
  const body = theme.match(/(^|\n)\.app\s*{([^}]*)}/)?.[2];
  if (!body) throw new Error("no .app rule in app-theme.css");
  const decls = new Map<string, string>();
  for (const [, name, value] of body.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    decls.set(name, value.trim());
  }
  return decls;
}

/** The brand values from the landing `@theme` block, which this brick reads but never edits. */
const brand = new Map([...globals.matchAll(/(--color-[\w-]+):\s*(#[0-9a-f]{6});/gi)].map(([, n, v]) => [n, v.toLowerCase()]));

/** Follows var() references through the .app block and the brand tokens down to a hex value. */
function resolve(value: string, decls = appBlock()): string {
  const ref = value.match(/^var\((--[\w-]+)\)$/)?.[1];
  if (!ref) return value.toLowerCase().replace(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/, "#$1$1$2$2$3$3");
  const next = decls.get(ref) ?? brand.get(ref);
  if (!next) throw new Error(`unresolved ${ref}`);
  return resolve(next, decls);
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const ROLES = [
  "--app-canvas",
  "--app-surface",
  "--app-sidebar",
  "--app-text",
  "--app-heading",
  "--app-text-muted",
  "--app-link",
  "--app-primary",
  "--app-primary-foreground",
  "--app-primary-hover",
  "--app-divider",
  "--app-border-input",
  "--app-focus",
  "--app-focus-width",
  "--app-focus-offset",
  "--app-success",
  "--app-warning",
  "--app-danger",
  "--app-neutral",
  "--app-sample-text",
  "--app-sample-border",
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `--app-chart-${n}`),
];

afterEach(cleanup);

describe("app colour roles", () => {
  it("defines every role from section 2.3 inside .app", () => {
    const decls = appBlock();
    for (const role of ROLES) expect(decls.has(role), role).toBe(true);
  });

  it("points the roles at the brand tokens", () => {
    const decls = appBlock();
    expect(decls.get("--app-canvas")).toBe("var(--color-page)");
    expect(decls.get("--app-sidebar")).toBe("var(--color-mist)");
    expect(decls.get("--app-text")).toBe("var(--color-body)");
    expect(decls.get("--app-heading")).toBe("var(--color-azure-ink)");
    expect(decls.get("--app-text-muted")).toBe("var(--color-muted)");
    expect(decls.get("--app-link")).toBe("var(--color-azure-link)");
    expect(decls.get("--app-primary")).toBe("var(--color-azure)");
    expect(decls.get("--app-primary-hover")).toBe("var(--color-azure-hover)");
    expect(decls.get("--app-divider")).toBe("var(--color-line)");
    expect(decls.get("--app-focus")).toBe("var(--color-azure)");
    expect(decls.get("--app-success")).toBe("var(--color-success)");
    expect(decls.get("--app-warning")).toBe("var(--color-warning)");
    expect(decls.get("--app-danger")).toBe("var(--color-danger)");
  });

  it("uses the provisional input border and says it waits for the founder", () => {
    expect(resolve("var(--app-border-input)")).toBe("#7d8fb3");
    expect(theme).toMatch(/provisional, founder to confirm, #246 Q3/);
  });

  it("uses the light chart colours from the brief, in order", () => {
    const expected = ["#0a6cff", "#7c3aed", "#db2777", "#d97706", "#059669", "#ea580c", "#0891b2", "#65a30d"];
    expected.forEach((hex, i) => expect(resolve(`var(--app-chart-${i + 1})`), `chart ${i + 1}`).toBe(hex));
  });

  it("keeps Signal Lime out of the light app", () => {
    expect(theme).not.toMatch(/--color-lime/);
    expect(theme.toLowerCase()).not.toContain("#b6f23a");
  });

  it("meets the contrast each role needs (WCAG 2.2 AA)", () => {
    const white = "#ffffff";
    const page = resolve("var(--app-canvas)");
    const mist = resolve("var(--app-sidebar)");
    expect(resolve("var(--app-surface)")).toBe(white);
    for (const bg of [white, page, mist]) {
      expect(contrast(resolve("var(--app-text)"), bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(resolve("var(--app-heading)"), bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(resolve("var(--app-text-muted)"), bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(resolve("var(--app-link)"), bg)).toBeGreaterThanOrEqual(4.5);
    }
    for (const role of ["--app-success", "--app-warning", "--app-danger", "--app-neutral", "--app-sample-text"]) {
      expect(contrast(resolve(`var(${role})`), white), role).toBeGreaterThanOrEqual(4.5);
    }
    // Text on azure is white only.
    expect(resolve("var(--app-primary-foreground)")).toBe(white);
    expect(contrast(resolve("var(--app-primary)"), white)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(resolve("var(--app-primary-hover)"), white)).toBeGreaterThanOrEqual(4.5);
    // Non-text edges and the focus ring: 3:1 (SC 1.4.11).
    expect(contrast(resolve("var(--app-border-input)"), white)).toBeGreaterThanOrEqual(3);
    expect(contrast(resolve("var(--app-sample-border)"), white)).toBeGreaterThanOrEqual(3);
    expect(contrast(resolve("var(--app-focus)"), white)).toBeGreaterThanOrEqual(3);
  });
});

describe("app scale tokens", () => {
  it("defines the type, spacing, radius, elevation and motion scales", () => {
    const decls = appBlock();
    const expected: Record<string, string> = {
      "--app-font-caption": "12px",
      "--app-font-dense": "14px",
      "--app-font-body": "16px",
      "--app-font-card-title": "18px",
      "--app-font-h2": "20px",
      "--app-font-h1": "24px",
      "--app-font-h1-home": "32px",
      "--app-space-1": "4px",
      "--app-space-2": "8px",
      "--app-space-3": "12px",
      "--app-space-4": "16px",
      "--app-space-5": "24px",
      "--app-space-6": "32px",
      "--app-space-7": "48px",
      "--app-radius-control": "8px",
      "--app-radius-card": "12px",
      "--app-radius-inset": "20px",
      "--app-shadow-card": "var(--shadow-sm)",
      "--app-shadow-overlay": "var(--shadow-md)",
      "--app-ease": "var(--ease-brand)",
      "--app-motion-fast": "120ms",
      "--app-motion-medium": "240ms",
      "--app-motion-slow": "480ms",
    };
    for (const [name, value] of Object.entries(expected)) expect(decls.get(name), name).toBe(value);
  });
});

describe("shadcn variables inside .app", () => {
  it("remap to the app roles", () => {
    const decls = appBlock();
    const expected: Record<string, string> = {
      "--background": "var(--app-surface)",
      "--foreground": "var(--app-text)",
      "--card": "var(--app-surface)",
      "--card-foreground": "var(--app-text)",
      "--popover": "var(--app-surface)",
      "--popover-foreground": "var(--app-text)",
      "--primary": "var(--app-primary)",
      "--primary-foreground": "var(--app-primary-foreground)",
      "--muted-foreground": "var(--app-text-muted)",
      "--destructive": "var(--app-danger)",
      "--border": "var(--app-divider)",
      "--input": "var(--app-border-input)",
      "--ring": "var(--app-focus)",
      "--sidebar": "var(--app-sidebar)",
      "--sidebar-foreground": "var(--app-text)",
      "--sidebar-primary": "var(--app-primary)",
      "--sidebar-border": "var(--app-divider)",
      "--sidebar-ring": "var(--app-focus)",
    };
    for (const [name, value] of Object.entries(expected)) expect(decls.get(name), name).toBe(value);
    for (let n = 1; n <= 8; n++) expect(decls.get(`--chart-${n}`)).toBe(`var(--app-chart-${n})`);
  });
});

describe("reduced motion", () => {
  it("one app-wide rule turns off transitions, animations and smooth scroll", () => {
    const rule = theme.match(/@media \(prefers-reduced-motion: reduce\)\s*{([\s\S]*?)}\s*}/)?.[1] ?? "";
    expect(rule).toMatch(/\.app \*/);
    expect(rule).toMatch(/\.app \*::before/);
    expect(rule).toMatch(/\.app \*::after/);
    expect(rule).toMatch(/transition: none !important/);
    expect(rule).toMatch(/animation: none !important/);
    expect(rule).toMatch(/scroll-behavior: auto !important/);
  });
});

describe("the .app scope", () => {
  it("is loaded by the app font scope, so only the app layouts get it", () => {
    expect(read("src/components/app/AppFontScope.tsx")).toMatch(/import "\.\/app-theme\.css";/);
  });

  it("wraps app content and is put on <body> while mounted, for portals", () => {
    const view = render(createElement(AppFontScope, null, createElement("p", null, "inside")));
    const scope = screen.getByText("inside").closest(".app");
    expect(scope).not.toBeNull();
    expect(scope!.classList.contains("app-fonts")).toBe(true);
    expect(document.body.classList.contains("app")).toBe(true);
    view.unmount();
    expect(document.body.classList.contains("app")).toBe(false);
  });

  it("leaves the landing tokens alone", () => {
    expect(globals).not.toMatch(/--app-/);
    expect(globals).not.toMatch(/\.app\b/);
  });
});
