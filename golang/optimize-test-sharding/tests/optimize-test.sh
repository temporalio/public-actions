#!/usr/bin/env bash
# Tests for scripts/optimize.sh: how it builds the optimizer's arguments and how it reports a
# failure. A fake optimizer records its arguments, so no Go or network is needed.
#
# Usage: bash golang/optimize-test-sharding/tests/optimize-test.sh
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OPTIMIZE="${SCRIPT_DIR}/../scripts/optimize.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

failures=0
fail() { echo "FAIL: $*"; failures=$((failures + 1)); }
pass() { echo "ok: $*"; }

# A fake optimizer that records one argument per line and exits with FAKE_STATUS, printing
# FAKE_STDERR to stderr first.
cat > "$WORK/fake-optimizer" <<'FAKE'
#!/usr/bin/env bash
printf '%s\n' "$@" > "$ARGS_FILE"
if [[ -n "${FAKE_STDERR:-}" ]]; then printf '%s\n' "$FAKE_STDERR" >&2; fi
exit "${FAKE_STATUS:-0}"
FAKE
chmod +x "$WORK/fake-optimizer"

# run_optimize <name> — run the script with the fake optimizer; the environment is the caller's.
# Sets $status; leaves the arguments in $WORK/args and the outputs in $WORK/output.
run_optimize() {
  : > "$WORK/output"
  : > "$WORK/args"
  ARGS_FILE="$WORK/args" GITHUB_OUTPUT="$WORK/output" OPTIMIZER="$WORK/fake-optimizer" \
    bash "$OPTIMIZE" 2> "$WORK/stderr"
  status=$?
}

expect_args() { # expect_args <name> <arg>...
  local name=$1
  shift
  if [[ "$(cat "$WORK/args")" == "$(printf '%s\n' "$@")" ]]; then
    pass "$name"
  else
    fail "$name: got [$(tr '\n' ' ' < "$WORK/args")], want [$*]"
  fi
}

# The workflow alone.
WORKFLOW=run-tests.yml run_optimize
[[ $status -eq 0 ]] && pass "succeeds" || fail "succeeds: status $status"
expect_args "workflow only" -workflow run-tests.yml
[[ ! -s "$WORK/output" ]] && pass "success sets no error output" || fail "success sets no error output"

# Optional inputs and extra arguments, one per line with blank lines ignored.
WORKFLOW=run-tests.yml LANE=functional ARTIFACT_PATTERN='junit-xml--*' EXTRA_ARGS=$'-event=merge_group\n\n-branch=' run_optimize
expect_args "all inputs" -workflow run-tests.yml -artifact-pattern 'junit-xml--*' -lane functional -event=merge_group -branch=

# The workflow is required.
(unset WORKFLOW; GITHUB_OUTPUT="$WORK/output" OPTIMIZER="$WORK/fake-optimizer" bash "$OPTIMIZE" 2> /dev/null)
[[ $? -ne 0 ]] && pass "requires the workflow" || fail "requires the workflow"

# A failure is passed through with its last diagnostics as the error output.
lines=$(seq 1 30 | sed 's/^/line /')
WORKFLOW=run-tests.yml FAKE_STATUS=3 FAKE_STDERR="$lines" run_optimize
[[ $status -eq 3 ]] && pass "propagates the exit status" || fail "propagates the exit status: $status"
grep -q '^error<<error_' "$WORK/output" && pass "sets the error output" || fail "sets the error output"
grep -q '^Test sharding optimization failed:$' "$WORK/output" && pass "error output has a heading" || fail "error output has a heading"
grep -q '^line 30$' "$WORK/output" && pass "error output keeps the last line" || fail "error output keeps the last line"
if grep -q '^line 10$' "$WORK/output"; then fail "error output keeps only the last 20 lines"; else pass "error output keeps only the last 20 lines"; fi
grep -q '^line 30$' "$WORK/stderr" && pass "diagnostics still reach stderr" || fail "diagnostics still reach stderr"

if [[ $failures -ne 0 ]]; then
  echo "$failures test(s) failed"
  exit 1
fi
