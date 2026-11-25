import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_GUARDS } from "../guards/registry";

/**
 * P08: a fingerprint of every prompt and every model id. Prompts are the template literals of 150 characters or more in each file that builds
 * or prompts an agent (whitespace folded), so a comment or a refactor does not change it and a changed instruction does. A change makes
 * tests/gate/prompt-lock.test.ts fail until a live eval of the new fingerprint is recorded (`npm run prompt-lock:update`).
 * `free` (10b, AC10) is the quoted ids of the FREE_CHAINS literal in free-models.ts, in order, comments stripped: reordering, adding or
 * removing a free-mode chain member changes it, a comment does not.
 */
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const fold = (s: string) => s.replace(/\s+/g, " ").trim();
const PROMPT_LITERAL = /`((?:[^`\\]|\\[\s\S])*)`/g;

export type Fingerprint = { files: Record<string, string>; models: string; free: string; combined: string };

/** The FREE_CHAINS literal's quoted ids, in order, with block and line comments removed first. */
function freeChainsHash(srcDir: string): string {
  const text = readFileSync(join(srcDir, "free-models.ts"), "utf8");
  const start = text.indexOf("export const FREE_CHAINS");
  if (start < 0) throw new Error("free-models.ts has no FREE_CHAINS literal");
  const end = text.indexOf("\n};", start);
  const literal = text.slice(start, end < 0 ? undefined : end).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  return sha([...literal.matchAll(/"([^"\s]+)"/g)].map((m) => m[1]!).join("\n"));
}

export function promptFingerprint(srcDir: string): Fingerprint {
  const files = [...new Set([...Object.values(AGENT_GUARDS).map((g) => g.file), "report/sections.ts", "report/wording.ts", "ledger/judge.ts"])].sort();
  const out: Record<string, string> = {};
  for (const f of files) {
    const text = readFileSync(join(srcDir, f), "utf8");
    const prompts = [...text.matchAll(PROMPT_LITERAL)].map((m) => fold(m[1]!)).filter((p) => p.length >= 150);
    out[f] = sha(prompts.join("\n---\n"));
  }
  // Model ids: every quoted model id in models.ts (defaults per role) in order.
  const models = readFileSync(join(srcDir, "models.ts"), "utf8");
  const ids = [...models.matchAll(/"((?:bedrock\/)?[a-z0-9-]+\.[a-z0-9.:_-]+)"/gi)].map((m) => m[1]!);
  const modelHash = sha(ids.join("\n"));
  const freeHash = freeChainsHash(srcDir);
  const combined = sha(Object.entries(out).map(([k, v]) => `${k}=${v}`).join("\n") + `\nmodels=${modelHash}\nfree=${freeHash}`);
  return { files: out, models: modelHash, free: freeHash, combined };
}

export type PromptLock = { fingerprint: Fingerprint; evidence: { items: string; date: string; note: string; result?: string; eval?: string } };
export function changedFiles(now: Fingerprint, locked: Fingerprint): string[] {
  const names = new Set([...Object.keys(now.files), ...Object.keys(locked.files)]);
  const changed = [...names].filter((n) => now.files[n] !== locked.files[n]);
  if (now.models !== locked.models) changed.push("models.ts (model ids)");
  if (now.free !== locked.free) changed.push("free-models.ts (free chains)");
  return changed;
}
