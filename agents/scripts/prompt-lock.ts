// npm run prompt-lock:show                      prints the fingerprint of the current prompts and model ids
// npm run prompt-lock:update -- --result <file> records it after a live eval. The result file is JSON: {"eval": "report", "date": "2026-11-16", "fingerprint": "<combined>", "note": "..."}
// The update refuses a result whose fingerprint is not the current one, so a live run of older prompts cannot unlock newer ones.
import { readFileSync, writeFileSync } from "node:fs";
import { promptFingerprint, type PromptLock } from "../src/gate/fingerprint";

const src = new URL("../src/", import.meta.url).pathname;
const lockPath = new URL("../evals/prompt-lock.json", import.meta.url).pathname;
const now = promptFingerprint(src);
const cmd = process.argv[2];
if (cmd === "show") { console.log(now.combined); process.exit(0); }
if (cmd === "update") {
  const i = process.argv.indexOf("--result");
  const file = i > 0 ? process.argv[i + 1] : undefined;
  if (!file) { console.error("usage: npm run prompt-lock:update -- --result <file>"); process.exit(2); }
  const r = JSON.parse(readFileSync(file, "utf8")) as { eval?: string; date?: string; fingerprint?: string; note?: string };
  if (!r.eval || !r.date || !r.note) { console.error("the result file needs eval, date and note"); process.exit(2); }
  if (r.fingerprint !== now.combined) { console.error(`refused: the result is for fingerprint ${String(r.fingerprint).slice(0, 12)}, the prompts now are ${now.combined.slice(0, 12)}. Run the live eval on the current prompts.`); process.exit(1); }
  const lock: PromptLock = { fingerprint: now, evidence: { items: "recorded by prompt-lock:update", date: r.date, note: r.note, eval: r.eval, result: file.split("/").pop() } };
  writeFileSync(lockPath, JSON.stringify(lock, null, 1) + "\n");
  console.log(`prompt lock updated to ${now.combined.slice(0, 12)}`);
  process.exit(0);
}
console.error("usage: prompt-lock show | update --result <file>");
process.exit(2);
