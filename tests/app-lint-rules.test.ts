import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// B9 of the app redesign (issue #246): the app reads from its tokens. Nothing under 12px, no raw hex colours, links on
// the link role, lucide as the one icon set, the Mist surface instead of the slate `bg-muted`, and board copy in plain
// words. The palette itself lives in `src/components/app/app-theme.css`, so that file is the one place hex is allowed.
const root = process.cwd();

const APP_DIRS = [
  "src/app/dashboard",
  "src/app/studio",
  "src/app/onboarding",
  "src/components/dashboard",
  "src/components/studio",
  "src/components/onboarding",
  "src/components/app/shell",
  "src/components/app/states",
];

function sourceFiles(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    if (statSync(join(root, rel)).isDirectory()) return sourceFiles(rel);
    return /\.(tsx?|css)$/.test(rel) && !/\.test\./.test(rel) ? [rel] : [];
  });
}

/** The file with block and line comments removed, so issue numbers such as `#246` in notes do not count. */
function code(file: string): string {
  return readFileSync(join(root, file), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`\w])\/\/.*$/gm, "$1");
}

/** `file:line: match` for every match of `pattern` in the commentless file. */
function hits(file: string, pattern: RegExp): string[] {
  return code(file)
    .split("\n")
    .flatMap((line, i) => [...line.matchAll(pattern)].map((m) => `${file}:${i + 1}: ${m[0]}`));
}

const FILES = APP_DIRS.flatMap(sourceFiles);
const all = (pattern: RegExp) => FILES.flatMap((file) => hits(file, pattern));

describe("app lint rules (B9)", () => {
  it("finds the app sources", () => {
    expect(FILES).toEqual(
      expect.arrayContaining([
        "src/components/dashboard/chrome.tsx",
        "src/components/studio/StudioShell.tsx",
        "src/components/app/shell/AppSidebar.tsx",
        "src/app/dashboard/layout.tsx",
      ]),
    );
  });

  it("no text is set under 12px", () => {
    const px = all(/text-\[(\d+(?:\.\d+)?)px\]/g).filter((h) => Number(/\[(\d+(?:\.\d+)?)px/.exec(h)![1]) < 12);
    const rem = all(/text-\[(\d*\.\d+)rem\]/g).filter((h) => Number(/\[(\d*\.\d+)rem/.exec(h)![1]) < 0.75);
    const css = all(/font-size:\s*(\d+(?:\.\d+)?)px/g).filter((h) => Number(/(\d+(?:\.\d+)?)px/.exec(h)![1]) < 12);
    expect([...px, ...rem, ...css]).toEqual([]);
  });

  it("no raw hex colours: the app tokens carry the palette", () => {
    expect(all(/(?<![\w&/-])#[0-9a-fA-F]{3,8}(?![\w-])/g)).toEqual([]);
  });

  it("icons come from lucide, never Tabler", () => {
    expect(all(/@tabler\/[\w-]+/g)).toEqual([]);
  });

  it("surfaces use the app Mist token, not the slate bg-muted", () => {
    expect(all(/\bbg-muted(?!-foreground)\b/g)).toEqual([]);
  });

  it("links use the app link role, not the button primary", () => {
    expect(all(/\btext-primary(?!-foreground)\b[^"`]*hover:underline/g)).toEqual([]);
  });

  it("board copy is in plain words", () => {
    expect(all(/\(v\d+\)|Compose your analytics workspace|Min\/max grid|Avg q\b/g)).toEqual([]);
  });
});
