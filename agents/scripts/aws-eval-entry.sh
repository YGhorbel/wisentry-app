#!/bin/sh
# Entry point of the eval image on AWS (one-off ECS task, infra/lib/eval-stack.ts). Runs one eval, then copies the result
# files it wrote to s3://$EVAL_BUCKET/runs/<stamp>-<name>/. Stdout (counts and rates only) goes to CloudWatch Logs.
# Usage (as the task command): <brief|streaks|insights|opportunities|report|onboarding|verifier|live|vis-judge|vis-run|monitor-theme> [extra args for the script]
set -eu
name="${1:-brief}"
[ $# -gt 0 ] && shift
case "$name" in
  brief)      set -- npm run eval:brief -- "$@" ;;
  streaks)    set -- npm run eval:brief -- --only streaks "$@" ;;
  insights)   set -- npx tsx scripts/eval-insights.ts "$@" ;;
  opportunities) set -- npx tsx scripts/eval-opportunities.ts "$@" ;;
  # The read-through model is a different family from the writers and the Verifier (Claude on Bedrock, the only Claude model callable from this account on 2026-11-15; Sonnet 5.5 is listed but not enabled).
  # The price is dollars per million tokens, used only for the cost bar; check it against the AWS Pricing API.
  report)     set -- env "MODEL_STRONG=${MODEL_STRONG:-bedrock/us.anthropic.claude-sonnet-4-6}" "REPORT_READTHROUGH_PRICE_IN_PER_M=${REPORT_READTHROUGH_PRICE_IN_PER_M:-3}" "REPORT_READTHROUGH_PRICE_OUT_PER_M=${REPORT_READTHROUGH_PRICE_OUT_PER_M:-15}" npx tsx scripts/eval-report.ts "$@" ;;
  onboarding) set -- npx tsx scripts/eval-onboarding.ts "$@" ;;
  verifier)   set -- npm run eval:verifier -- "$@" ;;
  live)       set -- npm run eval:live -- "$@" ;;
  vis-judge)  set -- npm run eval:vis-judge -- --judge llm "$@" ;;
  vis-run)    set -- npx tsx scripts/vis-live-run.ts "$@" ;;
  monitor-theme) set -- npm run eval:monitor-theme -- "$@" ;;
  *) echo "unknown eval: $name (brief, streaks, insights, opportunities, report, onboarding, verifier, live, vis-judge, vis-run, monitor-theme)" >&2; exit 2 ;;
esac

stamp="$(date -u +%Y%m%dT%H%M%SZ)-$name"
marker="/tmp/eval-start"
touch "$marker"
echo "eval $name starting ($stamp)"

status=0
"$@" || status=$?

# Upload only files written by this run (newer than the marker). A failed run still uploads what it wrote.
if [ -n "${EVAL_BUCKET:-}" ]; then
  files="$(find /app -path /app/node_modules -prune -o -type f -newer "$marker" -print)"
  if [ -n "$files" ]; then
    echo "$files" | while IFS= read -r f; do
      aws s3 cp --only-show-errors "$f" "s3://$EVAL_BUCKET/runs/$stamp/${f#/app/}"
    done
    echo "results: s3://$EVAL_BUCKET/runs/$stamp/"
  else
    echo "results: none written"
  fi
else
  echo "EVAL_BUCKET is not set: results stay in the container" >&2
fi
echo "eval $name finished with exit code $status"
exit "$status"
