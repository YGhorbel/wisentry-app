#!/usr/bin/env bash
# Starts the Wisentry agent team: `cos` as the main Claude Code session, the Telegram channel, the team-only
# settings (.claude/team-settings.json: permission rules and the guard hook), inside tmux, with sleep blocked.
# Usage: scripts/team/start.sh            new session
#        scripts/team/start.sh --continue resume the last session (keeps its history and scheduled jobs)
# See docs/runbook-team.md.
set -euo pipefail
cd "$(dirname "$0")/../.."

SESSION="wisentry-team"
CLAUDE_ARGS=(--agent cos --settings .claude/team-settings.json --channels plugin:telegram@claude-plugins-official)
if [[ "${1:-}" == "--continue" ]]; then CLAUDE_ARGS+=(--continue); fi

CMD=(claude "${CLAUDE_ARGS[@]}")
if command -v systemd-inhibit >/dev/null; then
  CMD=(systemd-inhibit --what=sleep:idle --who="Wisentry team" --why="Agent team session is running" "${CMD[@]}")
fi

if ! command -v tmux >/dev/null; then
  echo "tmux is not installed (sudo apt install tmux). Running in this terminal instead; keep it open." >&2
  exec "${CMD[@]}"
fi

if tmux has-session -t "$SESSION" 2>/dev/null; then
  echo "Already running. Attach with: tmux attach -t $SESSION"
  exit 0
fi

printf -v QUOTED '%q ' "${CMD[@]}"
tmux new-session -d -s "$SESSION" -c "$PWD" "$QUOTED"
echo "Started. Attach with: tmux attach -t $SESSION   (detach again with Ctrl-b then d)"
