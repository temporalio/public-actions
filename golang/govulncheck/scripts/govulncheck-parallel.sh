#!/usr/bin/env bash
set -euo pipefail

current_pid=''
base_pid=''
base_directory=''

cleanup() {
  local pid
  for pid in "$current_pid" "$base_pid"; do
    if [ -n "$pid" ]; then
      kill "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
  if [ -n "$base_directory" ]; then
    git worktree remove --force "$base_directory" 2>/dev/null || true
    rmdir "$base_directory" 2>/dev/null || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

check_scan_exit() {
  local status=$1 label=$2 stderr=$3
  # Exit code 3 means vulnerabilities were found, not that scanning failed.
  if [ "$status" -ne 0 ] && [ "$status" -ne 3 ]; then
    if [ -s "$stderr" ]; then
      echo "::group::govulncheck stderr ($label branch)"
      cat "$stderr"
      echo '::endgroup::'
    fi
    return "$status"
  fi
}

# A missing base must not reuse output from an earlier action invocation.
: > "${RUNNER_TEMP}/base-vulns.json"
govulncheck -json ./... > "${RUNNER_TEMP}/pr-vulns.json" 2> "${RUNNER_TEMP}/pr-vulns.stderr" &
current_pid=$!

# Separate worktrees keep both scans on their intended ref without moving HEAD.
base_directory=$(mktemp -d "${RUNNER_TEMP}/govulncheck-base.XXXXXX")
if git fetch --depth=1 origin "$BASE_SHA" && git worktree add --detach "$base_directory" "$BASE_SHA"; then
  (
    cd "$base_directory"
    exec govulncheck -json ./...
  ) > "${RUNNER_TEMP}/base-vulns.json" 2> "${RUNNER_TEMP}/base-vulns.stderr" &
  base_pid=$!
else
  echo '::warning::Failed to prepare base worktree; differential comparison will treat all findings as new'
fi

current_exit=0
wait "$current_pid" || current_exit=$?
current_pid=''
check_scan_exit "$current_exit" current "${RUNNER_TEMP}/pr-vulns.stderr"

# Base scanning is best-effort so its failure does not block the report.
if [ -n "$base_pid" ]; then
  base_exit=0
  wait "$base_pid" || base_exit=$?
  base_pid=''
  check_scan_exit "$base_exit" base "${RUNNER_TEMP}/base-vulns.stderr" || true
fi
