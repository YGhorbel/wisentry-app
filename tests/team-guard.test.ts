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
