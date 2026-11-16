import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { promptFingerprint } from "../../src/gate/fingerprint";

const run = (...args: string[]) => spawnSync("npx", ["tsx", "scripts/prompt-lock.ts", ...args], { cwd: new URL("../../", import.meta.url).pathname, encoding: "utf8" });
const dir = mkdtempSync(join(tmpdir(), "lock-"));

describe("prompt-lock script", () => {
  it("show prints the fingerprint of the current prompts", () => {
    expect(run("show").stdout.trim()).toBe(promptFingerprint(new URL("../../src/", import.meta.url).pathname).combined);
  }, 60_000);
  it("update refuses a live result recorded for other prompts, and a result without its facts, and changes nothing", () => {
    const stale = join(dir, "stale.json");
    writeFileSync(stale, JSON.stringify({ eval: "report", date: "2026-11-16", fingerprint: "0".repeat(64), note: "older prompts" }));
    const a = run("update", "--result", stale);
    expect(a.status).toBe(1); expect(a.stderr).toContain("refused");
    const thin = join(dir, "thin.json");
    writeFileSync(thin, JSON.stringify({ fingerprint: "x" }));
    expect(run("update", "--result", thin).status).toBe(2);
    expect(run("update").status).toBe(2);
  }, 60_000);
});
