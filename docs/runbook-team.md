# Runbook: the Wisentry agent team (Claude Code + Telegram)

Nine Claude Code agents run in one long-running session on the founder's PC. The founder prompts them from Telegram.

- **Main session:** `cos`, the Chief of Staff. It delegates to `arch`, `research`, `design`, `cloud`, `qa`, `eng`, `pm` and `growth`.
- **Files:**
  - agents: `.claude/agents/*.md`
  - shared rules: `.claude/skills/wisentry-telegram-style/`
  - team-only settings: `.claude/team-settings.json`, plus the guard hook `.claude/hooks/team-guard.mjs`
  - skills per agent: `docs/prompts/agent-team-skills-map.md`
- **Billing:** the team uses your normal Claude Code login. Telegram channels need a claude.ai login or a Console API key; they do not work on Bedrock.
- **Research preview:** Claude Code channels are a preview, so flags may change.

## One-time setup (on the PC unless stated)

1. **Telegram, on your phone:** open @BotFather.
   - `/newbot`, then pick a name and a username ending in `bot`. Copy the token.
   - `/setjoingroups`, pick the bot, choose **Disable**.
   - Leave Bot-to-Bot Communication Mode **off**.
2. **Install tmux:** `sudo apt install tmux`. Bun is already installed (`~/.bun/bin/bun`).
3. **Install the plugin:** in any Claude Code session in this repo, run `/plugin install telegram@claude-plugins-official`, then `/reload-plugins`.
4. **Store the token:** run `/telegram:configure <token>`. It is saved in `~/.claude/channels/telegram/.env`, outside the repo; never commit it.
5. **Start the team:** run `scripts/team/start.sh`, then `tmux attach -t wisentry-team`.
6. **Pair, from your phone:** send any message to your bot. It replies with a code. In the attached tmux window, run `/telegram:access pair <code>`, then `/telegram:access policy allowlist`. After that the bot drops messages from anyone else.
7. **Detach** with Ctrl-b, then d. The session keeps running.

## Daily use

- **Message the bot.** `cos` answers in one or two lines and puts long output in GitHub issues labelled `team-report` in the fork.
- **Permission prompts** come to Telegram as buttons; the plugin relays them. Approve only what you expect.
- **Approvals `cos` asks for** (`Approval required: ...? Reply yes/no.`) need a written `yes`. No answer means no.
- **Without asking you,** `qa` pushes `feat/*` branches, opens PRs in `YGhorbel/wisentry-app`, watches CI and merges.
- **Scheduled jobs:** a daily briefing at 08:00 and a research scan on Mondays at 07:00, both in PC local time.
  - They run only while the session is open and idle.
  - They expire after 7 days; `cos` re-creates them during the briefing.

## Token rule (founder, 2026-11-17)

- **Specialists start fresh on every job.** Each job is a new subagent call with a short brief. `cos` never resumes a finished specialist, and the specialists keep no memory between jobs.
- **Only `cos` keeps history,** and it compacts automatically once its context reaches 150,000 tokens (`CLAUDE_CODE_AUTO_COMPACT_WINDOW` in `scripts/team/start.sh`). Override it by setting the variable before starting; the allowed range is 100000 to 1000000. `cos` writes one memory line per finished job, so the essentials survive compaction.
- **To compact by hand,** attach to tmux and type `/compact`. Claude can't run it by itself, and a `/compact` sent from Telegram is likely delivered as plain text, not run.

## Stop, restart, recover

| What | Command |
|---|---|
| Pause the work | Tell the bot `stop`. `cos` stops delegating. |
| Stop the session | `tmux attach -t wisentry-team`, then `/exit` (or `tmux kill-session -t wisentry-team`) |
| Restart and keep history and jobs | `scripts/team/start.sh --continue` |
| PC slept or rebooted | Run `scripts/team/start.sh --continue`. Messages sent while it was down are not delivered; send them again. |
| Lost or leaked token | @BotFather `/revoke`, then `/telegram:configure <new token>`, then restart |
| Remove a paired sender | `/telegram:access` (see the plugin's `ACCESS.md`) |

`--continue` resumes the team's own conversation, using the ID saved in `~/.local/state/wisentry-team/session-id` when the team was started. Plain `claude --continue` could pick a desktop app session in this folder instead.

**Telegram works only in the team session.** The plugin is off in `~/.claude/settings.json` and on in `.claude/team-settings.json`. Only one program can read a bot's messages at a time, so a second session with the plugin would take the bot from the team.

`scripts/team/start.sh` wraps the session in `systemd-inhibit`, so the PC does not sleep while the team runs. Closing the laptop lid can still suspend it, depending on the power settings.

## Guards

`.claude/team-settings.json` applies only to the team session; normal sessions in this repo are unchanged. Its guard hook blocks:
- `.env` access
- pushing `main` (also `HEAD:main`, `--all`, `--mirror`), force-pushes, pushes without a named branch, and `upstream`. It reads each `git push` command on its own, so `main` in another command (`gh pr list --base main`, `git log origin/main`) or in a commit message is not blocked.
- any `gh` call aimed at a repo other than `YGhorbel/wisentry-app`
- `aws`, `cdk deploy`, `prompt-lock:update`, `rm -rf`, `npm publish`
- Telegram replies over 500 characters

The test is `tests/team-guard.test.ts`. Bedrock calls and live evals stay off until the founder says the AWS Error 002 block is cleared.

## Not verified yet

- **More than one bot** (one per specialist): the plugin reads `TELEGRAM_STATE_DIR` and `TELEGRAM_BOT_TOKEN`, so separate sessions with separate state directories may work. This is untested.
- **The full flow over Telegram** (`--agent`, `--channels` and `--settings` together) has not been run end to end. Step 6 above is that first test.
