#!/usr/bin/env node
// PreToolUse guard for the Wisentry agent team session (loaded only through .claude/team-settings.json).
// Blocks what the team must never do, even if a permission rule or a model mistake would let it through.
// Exit 0 with a JSON "deny" decision blocks the call; any other path lets the normal permission rules decide.
import { readFileSync } from "node:fs";

const MAX_TELEGRAM_CHARS = 500;

export function decide(input) {
  const tool = input?.tool_name ?? "";
  const ti = input?.tool_input ?? {};

  if (/^mcp__plugin_telegram_.*__(reply|edit_message)$/.test(tool)) {
    const text = String(ti.text ?? "");
    if (text.length > MAX_TELEGRAM_CHARS) return `Telegram reply is ${text.length} characters (max ${MAX_TELEGRAM_CHARS}). Send one or two lines and put the detail in a team-report issue.`;
    return null;
  }

  const paths = [ti.file_path, ti.path, ti.notebook_path].filter((p) => typeof p === "string");
  if (["Read", "Edit", "Write", "MultiEdit", "NotebookEdit", "Grep", "Glob"].includes(tool) && paths.some(isEnvFile)) {
    return "Reading or writing .env files is forbidden for the team.";
  }

  if (tool === "Bash") return checkBash(String(ti.command ?? ""));
  return null;
}

/** `.env`, `.env.local`, `agents/.env` and so on; `.env.example` stays readable. */
export function isEnvFile(p) {
  const base = p.split(/[\\/]/).pop() ?? "";
  return /^\.env(\..+)?$/.test(base) && base !== ".env.example";
}

export function checkBash(cmd) {
  const c = cmd.replace(/\s+/g, " ");
  if (/(^|[^\w.-])\.env(\.(?!example)[\w.-]+)?(?=$|[\s"'`;|&)>])/.test(c)) return "Commands that touch .env files are forbidden for the team.";
  if (/\bgit\b[^;&|]*\bpush\b/.test(c)) {
    if (/\s(--force|--force-with-lease|-f)(\s|=|$)/.test(c) || /\s\+\S/.test(c)) return "Force-push is forbidden.";
    if (/\bpush\b(?:\s+\S+)*\s+(\S+:)?(refs\/heads\/)?main(\s|$)/.test(c)) return "Pushing main is forbidden; merge through a PR in the fork.";
    if (/\bpush\b(?:\s+-\S+)*\s*$/.test(c)) return "Name the remote and a feat/* branch explicitly: git push -u origin feat/<name>.";
    if (/\bupstream\b/.test(c)) return "Pushing to upstream (the org repo) is forbidden.";
  }
  // The local checkout lives at ~/wisentry/wisentry-app, so drop local paths before looking for the org repo name.
  const repoRefs = c.replace(/(~|\/home\/[^\s/]+)(\/[^\s/"']+)*?\/wisentry\/wisentry-app\b/gi, "<local-checkout>");
  if (/(^|[^\w-])wisentry\/wisentry-app/i.test(repoRefs) && !/yghorbel\/wisentry-app/i.test(repoRefs)) return "The org repo Wisentry/wisentry-app is off limits; use --repo YGhorbel/wisentry-app.";
  if (/\bgh\b/.test(c) && /\b(pr|issue|api|run|workflow|release|repo)\b/.test(c) && /--repo\s+(?!YGhorbel\/wisentry-app\b)\S+/i.test(c)) return "gh may only target --repo YGhorbel/wisentry-app.";
  if (/\bgh\s+repo\s+(delete|edit|rename|archive)\b/.test(c) || /\bgh\s+api\b.*(-X|--method)\s*(DELETE|PUT)\b/i.test(c)) return "Destructive gh calls are forbidden.";
  if (/(^|[\s;&|(])aws(\s|$)/.test(c)) return "AWS CLI calls need the founder's approval and are not run by the team.";
  if (/\bcdk\b[^;&|]*\bdeploy\b/.test(c)) return "cdk deploy needs the founder's approval and is not run by the team.";
  if (/prompt-lock:update/.test(c)) return "prompt-lock:update needs a live eval and the founder's yes.";
  if (/\brm\s+(-\w*r\w*f|-\w*f\w*r)\b/.test(c)) return "rm -rf is forbidden; ask the founder.";
  if (/\bnpm\s+publish\b/.test(c)) return "npm publish is forbidden.";
  return null;
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop());
if (isMain) {
  let input = {};
  try { input = JSON.parse(readFileSync(0, "utf8") || "{}"); } catch { /* unreadable input: let the permission rules decide */ }
  const reason = decide(input);
  if (reason) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }));
  }
  process.exit(0);
}
