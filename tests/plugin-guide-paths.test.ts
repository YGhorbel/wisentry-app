import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * H15: the developer guide `docs/agents-system/07-adding-a-plugin.md` may only cite paths that exist, so it cannot drift from the code.
 * Checked: every backticked repo path (an optional `:line` suffix is dropped) and every relative Markdown link.
 * C6 of ADR #179: the class guide `08-adding-a-class.md` gets the same checks, and the plugin guide links to it.
 */
const root = process.cwd();
const GUIDE = "docs/agents-system/07-adding-a-plugin.md";
const CLASS_GUIDE = "docs/agents-system/08-adding-a-class.md";
const ROOTS = ["agents/", "src/", "docs/", "tests/", "content/", "scripts/", "fetcher/", "infra/", "drizzle/", "public/"];

/** Backticked tokens that start with a repo root folder, without a trailing `:12` or `:12-30`. */
function citedPaths(md: string): string[] {
  const out = new Set<string>();
  for (const m of md.matchAll(/`([^`\s]+)`/g)) {
    const token = m[1]!.replace(/:\d+(-\d+)?$/, "");
    if (ROOTS.some((r) => token.startsWith(r))) out.add(token);
  }
  return [...out];
}

/** Relative Markdown link targets, resolved from the guide's folder, without an anchor. */
function linkedPaths(md: string, fromDir: string): string[] {
  const out = new Set<string>();
  for (const m of md.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = m[1]!;
    if (/^[a-z]+:/i.test(target) || target.startsWith("#")) continue;
    out.add(path.normalize(path.join(fromDir, target.split("#")[0]!)));
  }
  return [...out];
}

const missing = (paths: string[]) => paths.filter((p) => !fs.existsSync(path.join(root, p)));

describe("the checker itself", () => {
  it("finds backticked repo paths, drops line suffixes and ignores other code spans", () => {
    const md = "See `agents/src/registry/index.ts:12`, `npm test`, `app.runs` and `docs/nope/missing.md`.";
    expect(citedPaths(md)).toEqual(["agents/src/registry/index.ts", "docs/nope/missing.md"]);
    expect(missing(citedPaths(md))).toEqual(["docs/nope/missing.md"]);
  });
  it("resolves relative links from the guide's folder and skips URLs and anchors", () => {
    const md = "[a](04-build-order.md#8) [b](https://example.com) [c](#top) [d](../missing.md)";
    expect(linkedPaths(md, "docs/agents-system")).toEqual(["docs/agents-system/04-build-order.md", "docs/missing.md"]);
  });
});

describe("H15 developer guide", () => {
  it("exists", () => {
    expect(fs.existsSync(path.join(root, GUIDE))).toBe(true);
  });

  const md = fs.existsSync(path.join(root, GUIDE)) ? fs.readFileSync(path.join(root, GUIDE), "utf8") : "";

  it("cites enough paths for the check to mean something", () => {
    expect(citedPaths(md).length).toBeGreaterThanOrEqual(20);
  });
  it("every path it cites exists", () => {
    expect(missing(citedPaths(md))).toEqual([]);
  });
  it("every relative link resolves", () => {
    expect(missing(linkedPaths(md, path.dirname(GUIDE)))).toEqual([]);
  });
  it("is linked from the status table in 04-build-order.md", () => {
    const order = fs.readFileSync(path.join(root, "docs/agents-system/04-build-order.md"), "utf8");
    expect(order.includes("07-adding-a-plugin.md"), "04-build-order.md does not link the guide").toBe(true);
  });
});

describe("C6 class guide", () => {
  it("exists", () => {
    expect(fs.existsSync(path.join(root, CLASS_GUIDE))).toBe(true);
  });

  const md = fs.existsSync(path.join(root, CLASS_GUIDE)) ? fs.readFileSync(path.join(root, CLASS_GUIDE), "utf8") : "";

  it("cites enough paths for the check to mean something", () => {
    expect(citedPaths(md).length).toBeGreaterThanOrEqual(20);
  });
  it("every path it cites exists", () => {
    expect(missing(citedPaths(md))).toEqual([]);
  });
  it("every relative link resolves", () => {
    expect(missing(linkedPaths(md, path.dirname(CLASS_GUIDE)))).toEqual([]);
  });
  it("is linked from the plugin guide", () => {
    const plugin = fs.readFileSync(path.join(root, GUIDE), "utf8");
    expect(plugin.includes("08-adding-a-class.md"), "07-adding-a-plugin.md does not link the class guide").toBe(true);
  });
});
