import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// B10 of the app redesign (issue #246, qa on PR #255). The same fix as tests/dashboard-link-colour.test.ts, for Studio:
// `src/app/globals.css` colours every `a:not([data-slot="button"])` azure outside any layer, and unlayered rules beat
// every `@layer`, so all 24 Studio sidebar links rendered rgb(11, 95, 232). The `.studio` reset stays unlayered, and
// links meant to show the link role use the scoped `.text-link` class (or sit in `.studio-prose`). jsdom does not
// model layers, so these read the stylesheet itself.
const root = process.cwd();
const read = (file: string) => readFileSync(join(root, file), "utf8");
const css = read("src/components/studio/studio.css").replace(/\/\*[\s\S]*?\*\//g, "");

/** Bodies of every `@layer ... { }` block, matched brace by brace. */
function layerBlocks(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/@layer[^{;]*{/g)) {
    let depth = 1;
    let i = m.index! + m[0].length;
    const start = i;
    while (i < text.length && depth > 0) {
      if (text[i] === "{") depth++;
      if (text[i] === "}") depth--;
      i++;
    }
    out.push(text.slice(start, i - 1));
  }
  return out;
}

/** The stylesheet with every `@layer` block cut out, so only unlayered rules remain. */
function unlayered(text: string): string {
  return layerBlocks(text).reduce((acc, block) => acc.replace(block, ""), text);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    if (statSync(join(root, rel)).isDirectory()) return sourceFiles(rel);
    return rel.endsWith(".tsx") ? [rel] : [];
  });
}

const reset = /\.studio a:not\(\[data-slot="button"\]\)\s*,\s*\.studio a:not\(\[data-slot="button"\]\):hover\s*{[^}]*color: inherit/;

describe("Studio link colours", () => {
  it("keeps the .studio link reset outside any @layer, so the global azure link rule cannot win", () => {
    for (const block of layerBlocks(css)) expect(block).not.toMatch(/a:not\(/);
    expect(unlayered(css)).toMatch(reset);
  });

  it("gives .text-link and prose links the app link role unlayered, later than the reset", () => {
    const textLink = /\.studio a\.text-link\s*,\s*\.studio a\.text-link:hover\s*{[^}]*color: var\(--app-link\)/;
    const prose = /\.studio \.studio-prose a\s*,\s*\.studio \.studio-prose a:hover\s*{[^}]*color: var\(--app-link\)/;
    for (const rule of [textLink, prose]) {
      expect(unlayered(css)).toMatch(rule);
      // Equal specificity with the reset, so it must come later to win.
      expect(css.search(rule)).toBeGreaterThan(css.search(reset));
    }
  });

  it("resets links in the mobile sidebar drawer too, which renders in a portal outside .studio and .dash", () => {
    // Below md the shadcn Sidebar is a Sheet in a portal on <body> (qa fix round 1 on B10): neither `.studio` nor `.dash`
    // reaches it, but `.app` does (AppFontScope copies it to <body>), and app-theme.css loads for Studio and the Board.
    const theme = read("src/components/app/app-theme.css").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const block of layerBlocks(theme)) expect(block).not.toMatch(/a:not\(/);
    const drawer = '\\.app \\[data-slot="sidebar"\\]\\[data-mobile="true"\\] a:not\\(\\[data-slot="button"\\]\\)';
    expect(unlayered(theme)).toMatch(new RegExp(`${drawer}\\s*,\\s*${drawer}:hover\\s*{[^}]*color: inherit`));
    // The drawer's anchors are the shadcn menu buttons, which carry this sidebar slot, not data-slot="button".
    expect(read("src/components/shadcn/sidebar.tsx")).toMatch(/data-slot="sidebar"\s+data-mobile="true"/);
  });

  it("Studio links use .text-link, since the text-(--app-link) utility loses to the reset", () => {
    const files = [...sourceFiles("src/components/studio"), ...sourceFiles("src/app/studio")];
    const offenders = files.filter((f) => /text-\(--app-link\)/.test(read(f)));
    expect(offenders).toEqual([]);
  });
});
