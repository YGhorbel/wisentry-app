// @vitest-environment node
import { describe, expect, it } from "vitest";
import { checkBash, decide, isEnvFile } from "../.claude/hooks/team-guard.mjs";

const bash = (command: string) => decide({ tool_name: "Bash", tool_input: { command } });

describe("team guard hook", () => {
  it("blocks pushes to main, force-pushes, bare pushes and upstream", () => {
    expect(bash("git push origin main")).toMatch(/main/);
    expect(bash("git push origin HEAD:main")).toMatch(/main/);
    expect(bash("git push -u origin feat/x --force")).toMatch(/Force/);
    expect(bash("git push origin +feat/x")).toMatch(/Force/);
    expect(bash("git push")).toMatch(/explicitly/);
    expect(bash("git push upstream feat/x")).toMatch(/upstream/);
  });

  it.each([
    ["git push origin main", /main/],
    ["git push origin HEAD:main", /main/],
    ["git push origin refs/heads/main", /main/],
    ["git push origin HEAD:refs/heads/main", /main/],
    ["git push origin feat/x:main", /main/],
    ["git push origin :main", /main/],
    ["git push origin --delete main", /main/],
    ["git push -u origin feat/x main", /main/],
    ["git -C /tmp/repo push origin main", /main/],
    ["cd agents && git push origin main", /main/],
    ["git push origin feat/x; git push origin main", /main/],
    ["bash -c 'git push origin main'", /main/],
    ["echo $(git push origin main)", /main/],
    ["git push --all origin", /main/],
    ["git push --mirror origin", /main/],
    ["git push origin feat/x --force", /Force/],
    ["git push -f origin feat/x", /Force/],
    ["git push -uf origin feat/x", /Force/],
    ["git push --force-with-lease origin feat/x", /Force/],
    ["git push origin +feat/x", /Force/],
    ["git push", /explicitly/],
    ["git push -u", /explicitly/],
    ["git push upstream feat/x", /upstream/],
  ])("blocks %s", (command, reason) => {
    expect(bash(command)).toMatch(reason);
  });

  it.each([
    "gh pr list --repo YGhorbel/wisentry-app --base main",
    "git push -u origin feat/x && gh pr create --repo YGhorbel/wisentry-app --base main --head feat/x",
    "git push -u origin feat/x && gh pr list --repo YGhorbel/wisentry-app --base main --state open",
    "git push origin feat/x && git log --oneline origin/main..HEAD",
    "git log origin/main",
    "git diff main...feat/x",
    "git fetch origin main && git rebase origin/main",
    "git commit -m 'push the fix to main and maintain the domain check'",
    'git commit -m "fix: stop the push guard firing on main in other commands"',
    "git commit -m \"$(cat <<'EOF'\nfix: push guard\n\nIt blocked gh pr list --base main after a push.\nEOF\n)\"",
    "git push -u origin feat/maintain-domain",
    "git push origin feat/main-menu",
    "cat docs/domain.md && git push -u origin feat/x",
    "git log --grep 'push main'",
  ])("allows %s", (command) => {
    expect(bash(command)).toBeNull();
  });

  it.each([
    ["gh pr merge 162 --repo YGhorbel/wisentry-app --merge", /PR merges/],
    ["gh pr merge", /PR merges/],
    ["gh pr merge --auto --merge 5 --repo YGhorbel/wisentry-app", /PR merges/],
    ["gh pr merge feat/x --repo YGhorbel/wisentry-app", /PR merges/],
    ["gh pr --repo YGhorbel/wisentry-app merge 5", /PR merges/],
    ["cd agents && gh pr merge 5 --repo YGhorbel/wisentry-app", /PR merges/],
    ["bash -c 'gh pr merge 5 --repo YGhorbel/wisentry-app'", /PR merges/],
    ["/usr/bin/gh pr merge 5 --repo YGhorbel/wisentry-app", /PR merges/],
    ["gh alias set m 'pr merge'", /PR merges/],
    ["gh api -X PUT repos/YGhorbel/wisentry-app/pulls/5/merge", /PR merges/],
    ["gh api --method=PUT repos/YGhorbel/wisentry-app/pulls/5/merge -f merge_method=merge", /PR merges/],
    ["gh api repos/YGhorbel/wisentry-app/pulls/5/merge --method PUT", /PR merges/],
    ["gh api repos/YGhorbel/wisentry-app/merges -f base=main -f head=feat/x", /PR merges/],
    ["gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: \"x\"}) { clientMutationId } }'", /PR merges/],
    ["gh api -X PATCH repos/YGhorbel/wisentry-app/git/refs/heads/main -f sha=abc", /main/],
  ])("blocks merging through gh: %s", (command, reason) => {
    expect(bash(command)).toMatch(reason);
  });

  it.each([
    "gh pr list --repo YGhorbel/wisentry-app --base main",
    "gh pr view 162 --repo YGhorbel/wisentry-app --json mergeable,mergedAt",
    "gh pr checks 5 --repo YGhorbel/wisentry-app",
    'gh pr list --repo YGhorbel/wisentry-app --search "merge"',
    "gh api repos/YGhorbel/wisentry-app/pulls/5",
    "gh api repos/YGhorbel/wisentry-app/git/refs/heads/main",
    "gh api -X PATCH repos/YGhorbel/wisentry-app/pulls/5 -f base=integration/overnight",
    "git merge --no-ff feat/x -m 'Merge feat/x into integration/overnight'",
    "git commit -m 'block gh pr merge into main'",
    "git log --grep 'merge main'",
  ])("allows %s", (command) => {
    expect(bash(command)).toBeNull();
  });

  it("blocks the GitHub MCP merge tool when the matcher passes it in", () => {
    const mcp = (tool_name: string) => decide({ tool_name, tool_input: { owner: "YGhorbel", repo: "wisentry-app", pull_number: 5 } });
    expect(mcp("mcp__plugin_ecc_github__merge_pull_request")).toMatch(/PR merges/);
    expect(mcp("mcp__plugin_ecc_github__get_pull_request")).toBeNull();
  });

  it.each([
    ["git push --prune origin 'refs/heads/*:refs/heads/*'", /[Ww]ildcard/],
    ["git push origin 'refs/heads/*:refs/heads/*'", /[Ww]ildcard/],
    ["git push origin '*:*'", /[Ww]ildcard/],
    ["git push origin 'feat/*'", /[Ww]ildcard/],
    ["git push origin refs/heads/*", /[Ww]ildcard/],
    ["git push origin :", /matching/],
    ["git -c push.default=matching push origin", /config|explicitly/],
    ["git -c push.default=matching push origin feat/x", /config/],
    ["git -c remote.origin.push=refs/heads/*:refs/heads/* push origin", /config|explicitly/],
    ["git push origin", /explicitly/],
    ["git push -u origin", /explicitly/],
    ["git push --repo=origin", /explicitly/],
    ["git push --repo origin", /explicitly/],
    ["git push origin HEAD", /HEAD/],
    ["git push -u origin @", /HEAD/],
    ["git push origin feat/x:heads/main", /main/],
  ])("closes push gaps: %s", (command, reason) => {
    expect(bash(command)).toMatch(reason);
  });

  it.each([
    "git push origin HEAD:integration/overnight",
    "git push -u origin HEAD:feat/x",
    "git push origin feat/x",
    "git push --repo=origin feat/x",
    "git -c user.name=x commit -m 'main'",
  ])("allows %s", (command) => {
    expect(bash(command)).toBeNull();
  });

  it("allows pushing a feat branch to the fork", () => {
    expect(bash("git push -u origin feat/team-setup")).toBeNull();
    expect(bash("cd agents && npm test")).toBeNull();
  });

  it("keeps gh on the fork", () => {
    expect(bash("gh pr create --repo YGhorbel/wisentry-app --base main --head feat/x")).toBeNull();
    expect(bash("gh pr list --repo Wisentry/wisentry-app")).toMatch(/org repo/);
    expect(bash("git clone https://github.com/Wisentry/wisentry-app")).toMatch(/org repo/);
    expect(bash("echo x >> /home/me/wisentry/wisentry-app/.claude/log.md")).toBeNull();
    expect(bash("cd ~/wisentry/wisentry-app && git status")).toBeNull();
    expect(bash("gh issue create --repo someone/else --title x")).toMatch(/only target/);
    expect(bash("gh api -X DELETE repos/YGhorbel/wisentry-app/git/refs/heads/x")).toMatch(/Destructive/);
  });

  it("blocks .env access through tools and shell, but not .env.example", () => {
    expect(isEnvFile("/repo/agents/.env")).toBe(true);
    expect(isEnvFile("/repo/.env.local")).toBe(true);
    expect(isEnvFile("/repo/.env.example")).toBe(false);
    expect(decide({ tool_name: "Read", tool_input: { file_path: "/repo/agents/.env" } })).toMatch(/\.env/);
    expect(decide({ tool_name: "Read", tool_input: { file_path: "/repo/.env.example" } })).toBeNull();
    expect(checkBash("cat agents/.env")).toMatch(/\.env/);
    expect(checkBash("grep KEY .env.local")).toMatch(/\.env/);
    expect(checkBash("cat .env.example")).toBeNull();
  });

  it("blocks AWS, deploys, prompt-lock updates and destructive commands", () => {
    expect(bash("aws s3 ls")).toMatch(/AWS/);
    expect(bash("cd infra && npx cdk deploy WisentryWeb")).toMatch(/cdk deploy/);
    expect(bash("cd agents && npm run prompt-lock:update -- --result x")).toMatch(/prompt-lock/);
    expect(bash("rm -rf src")).toMatch(/rm -rf/);
    expect(bash("npm publish")).toMatch(/publish/);
  });

  it("caps Telegram replies at 500 characters", () => {
    const reply = (text: string) => decide({ tool_name: "mcp__plugin_telegram_telegram__reply", tool_input: { chat_id: "1", text } });
    expect(reply("QA passed. 412 tests green.")).toBeNull();
    expect(reply("x".repeat(501))).toMatch(/500/);
  });
});
