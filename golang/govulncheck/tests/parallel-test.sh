#!/usr/bin/env bash
set -euo pipefail

action_directory="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
script="$action_directory/scripts/govulncheck-parallel.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
real_git=$(command -v git)
mkdir -p "$work/bin" "$work/origin"

git -C "$work/origin" init --quiet
git -C "$work/origin" config user.name 'Scan Test'
git -C "$work/origin" config user.email 'test@example.com'
echo base > "$work/origin/ref"
echo config > "$work/origin/config"
git -C "$work/origin" add ref config
git -C "$work/origin" commit --quiet -m base
base_sha=$(git -C "$work/origin" rev-parse HEAD)
echo current > "$work/origin/ref"
git -C "$work/origin" commit --quiet -am current

cat > "$work/bin/govulncheck" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
label=$(cat ref)
if [ "$label" = base ]; then
  echo 'scanner update' > config
  touch scanner-output
fi
echo "$$" > "$STATE/$label.pid"
touch "$STATE/$label.started"
if [ "${OVERLAP:-false}" = true ]; then
  other=base
  [ "$label" != base ] || other=current
  for ((i=0; i<200; i++)); do
    [ ! -f "$STATE/$other.started" ] || break
    sleep 0.05
  done
  [ -f "$STATE/$other.started" ] || exit 9
fi
if [ "${HOLD:-}" = "$label" ] || [ "${HOLD:-}" = both ]; then
  while :; do sleep 0.05; done
fi
printf '{"finding":{"osv":"%s"}}\n' "$label"
echo "$label diagnostic" >&2
if [ "$label" = current ]; then exit "${CURRENT_EXIT:-0}"; fi
exit "${BASE_EXIT:-0}"
EOF

cat > "$work/bin/git" <<'EOF'
#!/usr/bin/env bash
if [ "${FAIL_WORKTREE_ADD:-false}" = true ] && [ "$1" = worktree ] && [ "${2:-}" = add ]; then
  exit 1
fi
exec "$REAL_GIT" "$@"
EOF
chmod +x "$work/bin/govulncheck" "$work/bin/git"
export PATH="$work/bin:$PATH" REAL_GIT="$real_git"

new_case() {
  local name=$1
  case_directory="$work/$name"
  git clone --quiet "$work/origin" "$case_directory"
  export STATE="$case_directory/state" RUNNER_TEMP="$case_directory/temp" BASE_SHA="$base_sha"
  mkdir -p "$STATE" "$RUNNER_TEMP"
  echo 'caller data' > "$case_directory/config"
  original_head=$(git -C "$case_directory" rev-parse HEAD)
  unset OVERLAP HOLD CURRENT_EXIT BASE_EXIT FAIL_WORKTREE_ADD
}

run_scan() {
  status=0
  (cd "$case_directory" && bash "$script") > "$STATE/log" 2>&1 || status=$?
}

assert_cleaned() {
  [ "$(git -C "$case_directory" rev-parse HEAD)" = "$original_head" ]
  [ "$(cat "$case_directory/config")" = 'caller data' ]
  [ "$(git -C "$case_directory" worktree list --porcelain | awk '/^worktree / {n++} END {print n}')" = 1 ]
  [ -z "$(find "$RUNNER_TEMP" -name 'govulncheck-base.*' -print)" ]
  local pid_file
  for pid_file in "$STATE"/*.pid; do
    [ -f "$pid_file" ] || continue
    if kill -0 "$(cat "$pid_file")" 2>/dev/null; then
      echo "Scanner is still running: $(cat "$pid_file")" >&2
      return 1
    fi
  done
}

new_case overlap
export OVERLAP=true
run_scan
[ "$status" = 0 ]
grep -q current "$RUNNER_TEMP/pr-vulns.json"
grep -q base "$RUNNER_TEMP/base-vulns.json"
assert_cleaned
echo 'PASS: concurrent scans use the intended refs and preserve the caller checkout'

new_case findings
export CURRENT_EXIT=3 BASE_EXIT=3
run_scan
[ "$status" = 0 ]
assert_cleaned
echo 'PASS: vulnerability findings (exit 3) do not prevent reporting'

new_case current-failure
export OVERLAP=true CURRENT_EXIT=7 HOLD=base
run_scan
[ "$status" = 7 ]
grep -q 'current diagnostic' "$STATE/log"
assert_cleaned
echo 'PASS: current scan failure propagates and stops the base scan'

new_case base-failure
export BASE_EXIT=7
run_scan
[ "$status" = 0 ]
grep -q 'base diagnostic' "$STATE/log"
grep -q current "$RUNNER_TEMP/pr-vulns.json"
assert_cleaned
echo 'PASS: base scan failure remains best-effort'

for failure in fetch worktree; do
  new_case "base-$failure-failure"
  echo stale > "$RUNNER_TEMP/base-vulns.json"
  if [ "$failure" = fetch ]; then
    export BASE_SHA=0000000000000000000000000000000000000000
  else
    export FAIL_WORKTREE_ADD=true
  fi
  run_scan
  [ "$status" = 0 ]
  [ ! -s "$RUNNER_TEMP/base-vulns.json" ]
  grep -q '::warning::Failed to prepare base worktree' "$STATE/log"
  grep -q current "$RUNNER_TEMP/pr-vulns.json"
  assert_cleaned
  echo "PASS: base $failure failure still scans current and clears stale base output"
done

new_case cancellation
export HOLD=both
(cd "$case_directory" && exec bash "$script") > "$STATE/log" 2>&1 &
script_pid=$!
for ((i=0; i<200; i++)); do
  [ ! -f "$STATE/base.started" ] || break
  sleep 0.05
done
[ -f "$STATE/base.started" ]
kill -TERM "$script_pid"
status=0
wait "$script_pid" || status=$?
[ "$status" = 143 ]
assert_cleaned
echo 'PASS: cancellation stops both scanners and removes the worktree'
