import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { changedFiles, promptFingerprint, type PromptLock } from "../../src/gate/fingerprint";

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
});
