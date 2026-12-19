#!/usr/bin/env bash
# Merges a PR at an exact head commit, retrying while GitHub reports it isn't
# mergeable yet (for example, required checks or code scanning still finishing).
#
# Usage: merge-pr.sh <number> <head-sha>
# Requires GH_TOKEN and GH_REPO.

set -euo pipefail

number=$1
sha=$2

for attempt in $(seq 1 10); do
  state=$(gh pr view "$number" --json state,headRefOid --jq '.state + " " + .headRefOid')
  case "$state" in
    "MERGED $sha") echo "PR #$number is already merged at $sha."; exit 0 ;;
    "OPEN $sha") ;;
    *) echo "PR #$number is no longer open at $sha (now: $state)." >&2; exit 1 ;;
  esac

  if gh pr merge "$number" --merge --match-head-commit "$sha"; then
    exit 0
  fi
  echo "Merge attempt $attempt for PR #$number failed; retrying in 60s."
  sleep 60
done

echo "Gave up merging PR #$number." >&2
exit 1
