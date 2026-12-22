#!/usr/bin/env bash
# Commit the given paths as the data bot and push, rebasing over parallel jobs' pushes.
# Usage: scripts/commit.sh "message" path [path ...]
set -euo pipefail
message="$1"; shift
git config user.name 'trade-monitor-bot'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git add -- "$@"
if git diff --cached --quiet; then
  echo 'No new data'
  exit 0
fi
git commit -q -m "$message $(date -u +%Y-%m-%dT%H:%MZ)"
for attempt in 1 2 3 4 5; do
  if git pull --rebase -q origin main && git push -q origin HEAD:main; then
    exit 0
  fi
  git rebase --abort 2>/dev/null || true  # leave no half-done rebase behind for the next attempt
  sleep $((attempt * 5))
done
exit 1
