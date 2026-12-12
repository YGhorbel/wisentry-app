import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// B9 of the app redesign (issue #246, qa on PR #255). `src/app/globals.css` colours every
// `a:not([data-slot="button"])` azure outside any layer, and unlayered rules beat every `@layer`. So the `.dash` link
// reset must stay unlayered, or all board links (sidebar Inbox, Board, Mentions...) turn blue. Links meant to show the
// link role use the scoped `.text-link` class, which wins by specificity. jsdom does not model layers, so these read
// the stylesheet itself.
const root = process.cwd();
const read = (file: string) => readFileSync(join(root, file), "utf8");
const css = read("src/components/dashboard/dashboard.css").replace(/\/\*[\s\S]*?\*\//g, "");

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

describe("dashboard link colours", () => {
  it("keeps the .dash link reset outside any @layer, so the global azure link rule cannot win", () => {
    for (const block of layerBlocks(css)) expect(block).not.toMatch(/a:not\(/);
    expect(unlayered(css)).toMatch(/\.dash a:not\(\[data-slot="button"\]\)\s*,\s*\.dash a:not\(\[data-slot="button"\]\):hover\s*{[^}]*color: inherit/);
  });

  it("gives .text-link links the app link role unlayered, at rest and on hover", () => {
    const rest = /\.dash a\.text-link\s*,\s*\.dash a\.text-link:hover\s*{[^}]*color: var\(--app-link\)/;
    expect(unlayered(css)).toMatch(rest);
    expect(unlayered(css)).toMatch(/\.dash a\.text-link:hover\s*{[^}]*text-decoration: underline/);
    // Later than the reset, so the equal-specificity selectors resolve to the link colour.
    expect(css.search(rest)).toBeGreaterThan(css.search(/\.dash a:not\(\[data-slot="button"\]\)\s*,/));
  });

  it("dashboard links use .text-link, since the text-(--app-link) utility loses to the reset", () => {
    const offenders = sourceFiles("src/components/dashboard").filter((f) => /\btext-\(--app-link\)/.test(read(f)));
    expect(offenders).toEqual([]);
  });
});
