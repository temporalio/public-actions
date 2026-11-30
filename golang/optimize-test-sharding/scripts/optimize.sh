#!/usr/bin/env bash
# Runs the test sharding optimizer. If it fails, its last diagnostics become the step's
# `error` output, because a failed composite action publishes no outputs.
#
# Environment: WORKFLOW (required), LANE, ARTIFACT_PATTERN, EXTRA_ARGS (one argument per
# line), GITHUB_OUTPUT. OPTIMIZER overrides the optimizer binary, for tests.
set -euo pipefail

: "${WORKFLOW:?}" "${GITHUB_OUTPUT:?}"
optimizer="${OPTIMIZER:-optimize-test-sharding}"

args=(-workflow "$WORKFLOW")
if [[ -n "${ARTIFACT_PATTERN:-}" ]]; then
  args+=(-artifact-pattern "$ARTIFACT_PATTERN")
fi
if [[ -n "${LANE:-}" ]]; then
  args+=(-lane "$LANE")
fi
while IFS= read -r arg; do
  if [[ -n "$arg" ]]; then
    args+=("$arg")
  fi
done <<< "${EXTRA_ARGS:-}"

err=$(mktemp)
trap 'rm -f "$err"' EXIT

status=0
"$optimizer" "${args[@]}" 2> "$err" || status=$?
cat "$err" >&2

if [[ $status -ne 0 ]]; then
  delimiter="error_${RANDOM}${RANDOM}"
  {
    echo "error<<${delimiter}"
    echo "Test sharding optimization failed:"
    tail -20 "$err"
    echo "${delimiter}"
  } >> "$GITHUB_OUTPUT"
  exit "$status"
fi
