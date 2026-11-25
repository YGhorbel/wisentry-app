import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { changedFiles, promptFingerprint, type Fingerprint, type PromptLock } from "../../src/gate/fingerprint";

const src = new URL("../../src/", import.meta.url).pathname;
const lock = JSON.parse(readFileSync(new URL("../../evals/prompt-lock.json", import.meta.url), "utf8")) as PromptLock;

describe("prompt lock (P08)", () => {
  it("the prompts and model ids are the ones a live eval was recorded for", () => {
    const now = promptFingerprint(src);
    const changed = changedFiles(now, lock.fingerprint);
    expect(changed, `A prompt or model id changed in: ${changed.join(", ")}. Run the live eval on AWS (scripts/aws-eval.sh), put the fingerprint printed by \`npm run prompt-lock:show\` in the result file, then run \`npm run prompt-lock:update -- --result <file>\` and commit evals/prompt-lock.json.`).toEqual([]);
    expect(now.combined).toBe(lock.fingerprint.combined);
  });
  it("the lock says which live results it rests on", () => {
    expect(lock.evidence.items.length).toBeGreaterThan(10);
    expect(lock.evidence.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it("a changed instruction changes the fingerprint, a comment does not", () => {
    const base = promptFingerprint(src);
    expect(promptFingerprint(src).combined).toBe(base.combined); // stable
    expect(changedFiles({ ...base, files: { ...base.files, "report/writer.ts": "x" } }, base)).toEqual(["report/writer.ts"]);
    expect(changedFiles({ ...base, models: "other" }, base)).toEqual(["models.ts (model ids)"]);
  });
  it("12 (AC10): a free chain's order or members change the free hash and combined, a comment does not, and changedFiles names it", () => {
    const base = promptFingerprint(src);
    expect(base.free).toMatch(/^[0-9a-f]{64}$/);
    const dir = mkdtempSync(join(tmpdir(), "free-lock-"));
    cpSync(src, dir, { recursive: true });
    const file = join(dir, "free-models.ts");
    const text = readFileSync(file, "utf8");
    const at = (fp: Fingerprint) => ({ free: fp.free, combined: fp.combined });
    // A comment inside the FREE_CHAINS literal, and one outside it.
    writeFileSync(file, text.replace("export const FREE_CHAINS", "// a note about \"groq/x/y\"\nexport const FREE_CHAINS").replace("  cheap: [", "  // \"openrouter/a/b:free\" was tried\n  cheap: ["));
    expect(at(promptFingerprint(dir))).toEqual(at(base));
    // Two ids swapped.
    writeFileSync(file, text.replace('"groq/openai/gpt-oss-20b", "groq/openai/gpt-oss-120b"', '"groq/openai/gpt-oss-120b", "groq/openai/gpt-oss-20b"'));
    const swapped = promptFingerprint(dir);
    expect(swapped.free).not.toBe(base.free);
    expect(swapped.combined).not.toBe(base.combined);
    expect(changedFiles(swapped, base)).toEqual(["free-models.ts (free chains)"]);
    // A member removed.
    writeFileSync(file, text.replace(', "openrouter/liquid/lfm-3-1.7b:free"', ""));
    expect(promptFingerprint(dir).free).not.toBe(base.free);
    expect(changedFiles({ ...base, free: "other" }, base)).toEqual(["free-models.ts (free chains)"]);
  });
  it("12 (AC10): a lock written before 10b has no free hash, so it names the free chains until it is updated", () => {
    const base = promptFingerprint(src);
    const { free: _f, ...old } = base;
    expect(changedFiles(base, old as Fingerprint)).toEqual(["free-models.ts (free chains)"]);
  });
});
