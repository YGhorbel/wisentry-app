#!/usr/bin/env bash
# Starts the Wisentry agent team: `cos` as the main Claude Code session, the Telegram channel, the team-only
# settings (.claude/team-settings.json: permission rules and the guard hook), inside tmux, with sleep blocked.
# Usage: scripts/team/start.sh            new session
#        scripts/team/start.sh --continue resume the last session (keeps its history and scheduled jobs)
# See docs/runbook-team.md.
set -euo pipefail
cd "$(dirname "$0")/../.."

SESSION="wisentry-team"
# Token rule (2026-11-17): the session compacts early on its own (documented range 100000 to 1000000 tokens).
# Specialists start each job with a fresh context; see .claude/agents/cos.md.
COMPACT_WINDOW="${CLAUDE_CODE_AUTO_COMPACT_WINDOW:-150000}"
CLAUDE_ARGS=(--agent cos --settings .claude/team-settings.json --channels plugin:telegram@claude-plugins-official)

# The team's conversation ID is saved outside the repo. Resuming uses it, because plain `claude --continue` picks the
# most recent conversation in this folder, which can be a desktop app session instead of the team.
STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/wisentry-team"
ID_FILE="$STATE_DIR/session-id"
mkdir -p "$STATE_DIR"
if [[ "${1:-}" == "--continue" ]]; then
  if [[ ! -s "$ID_FILE" ]]; then
    echo "No saved team session in $ID_FILE. Start a new one with scripts/team/start.sh" >&2
    exit 1
  fi
  CLAUDE_ARGS+=(--resume "$(cat "$ID_FILE")")
else
  SESSION_ID="$(cat /proc/sys/kernel/random/uuid 2>/dev/null || uuidgen)"
  CLAUDE_ARGS+=(--session-id "$SESSION_ID")
  printf '%s\n' "$SESSION_ID" > "$ID_FILE"
fi

CMD=(env CLAUDE_CODE_AUTO_COMPACT_WINDOW="$COMPACT_WINDOW" claude "${CLAUDE_ARGS[@]}")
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
