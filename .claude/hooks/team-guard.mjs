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

  // The team-settings matcher does not pass MCP GitHub tools to this hook today; this fires only if it is widened.
  if (/^mcp__.*github.*__merge_pull_request$/.test(tool)) return MERGE_REASON;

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
  for (const words of shellSegments(cmd)) {
    const reason = checkGitPush(words) ?? checkGh(words);
    if (reason) return reason;
  }
  // The local checkout lives at ~/wisentry/wisentry-app, so drop local paths before looking for the org repo name.
  const repoRefs = c.replace(/(~|\/home\/[^\s/]+)(\/[^\s/"']+)*?\/wisentry\/wisentry-app\b/gi, "<local-checkout>");
  if (/(^|[^\w-])wisentry\/wisentry-app/i.test(repoRefs) && !/yghorbel\/wisentry-app/i.test(repoRefs)) return "The org repo Wisentry/wisentry-app is off limits; use --repo YGhorbel/wisentry-app.";
  if (/\bgh\b/.test(c) && /\b(pr|issue|api|run|workflow|release|repo)\b/.test(c) && /--repo\s+(?!YGhorbel\/wisentry-app\b)\S+/i.test(c)) return "gh may only target --repo YGhorbel/wisentry-app.";
  if (/\bgh\s+repo\s+(delete|edit|rename|archive)\b/.test(c) || /\bgh\s+api\b.*(-X|--method)[\s=]*(DELETE|PUT)\b/i.test(c)) return "Destructive gh calls are forbidden.";
  if (/(^|[\s;&|(])aws(\s|$)/.test(c)) return "AWS CLI calls need the founder's approval and are not run by the team.";
  if (/\bcdk\b[^;&|]*\bdeploy\b/.test(c)) return "cdk deploy needs the founder's approval and is not run by the team.";
  if (/prompt-lock:update/.test(c)) return "prompt-lock:update needs a live eval and the founder's yes.";
  if (/\brm\s+(-\w*r\w*f|-\w*f\w*r)\b/.test(c)) return "rm -rf is forbidden; ask the founder.";
  if (/\bnpm\s+publish\b/.test(c)) return "npm publish is forbidden.";
  return null;
}

/**
 * Splits a shell command into simple commands (word lists), cutting at ; & | ( ) ` and newlines outside quotes.
 * Quoted text stays one word, so a commit message or `--base main` in another command is never read as a push;
 * the quoted text is also parsed on its own, so `bash -c 'git push origin main'` and "$(...)" are still checked.
 */
export function shellSegments(cmd, depth = 0) {
  const segments = [];
  const nested = [];
  let words = [];
  let word = null;
  const endWord = () => { if (word !== null) words.push(word); word = null; };
  const endSegment = () => { endWord(); if (words.length) segments.push(words); words = []; };
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      let text = "";
      while (j < cmd.length && cmd[j] !== ch) {
        if (ch === '"' && cmd[j] === "\\" && j + 1 < cmd.length) j++;
        text += cmd[j++];
      }
      word = (word ?? "") + text;
      nested.push(text);
      i = j;
    } else if (ch === "\\" && i + 1 < cmd.length) {
      word = (word ?? "") + cmd[++i];
    } else if (ch === "$" && cmd[i + 1] === "(") {
      endSegment();
    } else if (/[;&|()`\n\r]/.test(ch)) {
      endSegment();
    } else if (/\s/.test(ch)) {
      endWord();
    } else {
      word = (word ?? "") + ch;
    }
  }
  endSegment();
  if (depth < 3) for (const text of nested) if (/[\s;&|()`$]/.test(text)) segments.push(...shellSegments(text, depth + 1));
  return segments;
}

// Words that can come before the real command in a simple command.
const PREFIX_WORDS = new Set(["sudo", "command", "exec", "env", "time", "nohup", "builtin", "xargs", "if", "then", "else", "elif", "do", "while", "until", "!", "{"]);
const GIT_OPTS_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env", "--super-prefix", "--exec-path"]);
const PUSH_OPTS_WITH_VALUE = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
// git expands a destination `heads/main` to refs/heads/main too.
const isMainRef = (ref) => ref === "main" || ref === "heads/main" || ref === "refs/heads/main";
// `-c` keys that change what a push sends or where: push.default=matching, remote.*.push, remote.*.mirror, branch.*.merge, url.*.pushInsteadOf.
const PUSH_CONFIG = /^(push|remote|branch|url)\./i;

/** Index of the command word in a simple command, after `sudo`, `env`, `VAR=x` and the like. */
function commandIndex(words) {
  let i = 0;
  while (i < words.length && (PREFIX_WORDS.has(words[i]) || /^\w+=/.test(words[i]))) i++;
  return i;
}
const commandName = (word) => (word ?? "").split("/").pop();

/**
 * Checks one simple command; only `git [global options] push ...` is looked at.
 * Every push must name the remote and at least one plain refspec, so push.default, remote.*.push and the current
 * branch never decide what is sent: that closes `git push origin` on main and `git -c push.default=matching push origin`
 * without the hook having to read the repo. Wildcards, the matching refspec `:` and a bare `HEAD` are refused too.
 */
export function checkGitPush(words) {
  let i = commandIndex(words);
  if (commandName(words[i]) !== "git") return null;
  const configKeys = [];
  for (i++; i < words.length && words[i].startsWith("-"); i++) {
    if (words[i] === "-c" || words[i] === "--config-env") configKeys.push(words[i + 1] ?? "");
    else if (words[i].startsWith("--config-env=")) configKeys.push(words[i].slice("--config-env=".length));
    if (GIT_OPTS_WITH_VALUE.has(words[i])) i++;
  }
  if (words[i] !== "push") return null;
  if (configKeys.some((k) => PUSH_CONFIG.test(k))) return "Push config overrides (-c push.*, remote.*, branch.*, url.*) are forbidden on git push.";

  const args = words.slice(i + 1);
  const positionals = [];
  let force = false, everything = false, repoOption = false, optionsDone = false;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (/^\d*[<>]/.test(a)) { if (/^\d*[<>]+&?$/.test(a)) k++; continue; }
    if (optionsDone || !a.startsWith("-") || a === "-") { positionals.push(a); continue; }
    if (a === "--") { optionsDone = true; continue; }
    const name = a.split("=")[0];
    if (/^--force(-with-lease|-if-includes)?$/.test(name) || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a)) force = true;
    if (name === "--all" || name === "--mirror" || name === "--branches") everything = true;
    if (name === "--repo") repoOption = true;
    if (PUSH_OPTS_WITH_VALUE.has(a)) k++;
  }

  if (force || positionals.some((p) => p.startsWith("+"))) return "Force-push is forbidden.";
  if (everything) return "Pushing all branches includes main; push one feat/* branch.";
  if (positionals.some((p) => isMainRef(p.replace(/^\+/, "").split(":").pop()))) return "Pushing main is forbidden; merge through a PR in the fork.";
  const refspecs = repoOption ? positionals : positionals.slice(1);
  if (refspecs.length === 0) return "Name the remote and a feat/* branch explicitly: git push -u origin feat/<name>.";
  if (refspecs.some((r) => r.includes("*"))) return "Wildcard refspecs can push main; push one named branch.";
  if (refspecs.some((r) => r === ":")) return "The matching refspec ':' pushes main; push one named branch.";
  if (refspecs.some((r) => r === "HEAD" || r === "@")) return "A bare HEAD pushes the current branch, which may be main; name the target: git push origin HEAD:feat/<name>.";
  if (args.some((a) => /\bupstream\b/.test(a))) return "Pushing to upstream (the org repo) is forbidden.";
  return null;
}

export const MERGE_REASON = "PR merges are forbidden for the team: PRs into main are the founder's to merge. Merge a stacked branch with git merge, then git push origin HEAD:integration/overnight.";
const GH_OPTS_WITH_VALUE = new Set(["-R", "--repo", "--hostname"]);

/**
 * Checks one simple command; only `gh ...` is looked at.
 * The hook cannot see a PR's base without a network call, so the rule is the simplest safe one: every `gh pr merge`
 * is refused, whatever the number, branch or flags. The integration flow does not need it: qa merges stacked branches
 * locally and pushes HEAD:integration/overnight. The same goes for the REST merge endpoints, the GraphQL merge
 * mutations, a `gh alias` that wraps a merge, and any API write to refs/heads/main.
 */
export function checkGh(words) {
  const i = commandIndex(words);
  if (commandName(words[i]) !== "gh") return null;
  const args = words.slice(i + 1);
  const subcommands = [];
  let method = null, fields = false;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === "-X" || a === "--method") method = args[++k] ?? "";
    else if (a.startsWith("--method=")) method = a.slice("--method=".length);
    else if (/^-X\w/.test(a)) method = a.slice(2);
    else if (/^(-f|-F|--field|--raw-field|--input)(=|$)/.test(a)) fields = true;
    if (GH_OPTS_WITH_VALUE.has(a)) k++;
    else if (!a.startsWith("-")) subcommands.push(a);
  }
  const [group, action] = subcommands;
  if (group === "pr" && action === "merge") return MERGE_REASON;
  if (group === "alias" && args.some((a) => /\bmerge\b/.test(a))) return MERGE_REASON;
  if (group !== "api") return null;
  const text = args.join(" ");
  if (/\bpulls\/[^\s/]+\/merge\b/.test(text) || /\brepos\/[^\s/]+\/[^\s/]+\/merges\b/.test(text)) return MERGE_REASON;
  if (/\b(mergePullRequest|enablePullRequestAutoMerge|mergeBranch)\b/.test(text)) return MERGE_REASON;
  const writes = method !== null ? method.toUpperCase() !== "GET" : fields;
  if (writes && /\brefs\/heads\/main(?![\w/.-])/.test(text)) return "Moving main through the API is forbidden; merge through a PR in the fork.";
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
