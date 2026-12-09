import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findUnharnessed } from "../src/harness/coverage";

/** H2: every `createWorkflow({ ... })` in src carries `options: runRecordOptions(...)`, so every run lands in app.runs. */
const SRC = join(__dirname, "..", "src");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") ? [p] : [];
  });
}

describe("harness coverage", () => {
  it("fails on a planted workflow that lacks the harness options", () => {
    const planted = `export const w = createWorkflow({ id: "planted", inputSchema: I, outputSchema: O }).then(a).commit();`;
    expect(findUnharnessed(planted)).toEqual(["planted"]);
    const multi = `createWorkflow({\n  id: "multi",\n  inputSchema: I,\n  outputSchema: O,\n})`;
    expect(findUnharnessed(multi)).toEqual(["multi"]);
  });

  it("passes a planted workflow that carries the options", () => {
    const ok = `createWorkflow({ id: "ok", inputSchema: I, outputSchema: O, options: runRecordOptions(rec, { runKind: "ok" }) })`;
    expect(findUnharnessed(ok)).toEqual([]);
  });

  it("every workflow in src records its runs", () => {
    const missing: string[] = [];
    let total = 0;
    for (const f of files(SRC).filter((p) => !p.startsWith(join(SRC, "harness")))) { // harness/ only names createWorkflow in its docs
      const src = readFileSync(f, "utf8");
      total += (src.match(/\bcreateWorkflow\(\{/g) ?? []).length;
      for (const id of findUnharnessed(src)) missing.push(`${f.slice(SRC.length + 1)}: ${id}`);
    }
    expect(missing).toEqual([]);
    expect(total).toBe(12); // 12 since the report became the reportRun workflow (report/workflow.ts, H18)
  });
});
