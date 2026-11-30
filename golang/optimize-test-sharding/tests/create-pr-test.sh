#!/usr/bin/env bash
# Tests for scripts/create-pr.sh against a local bare git remote and a fake gh that records its
# calls, so no network or GitHub token is needed.
#
# Usage: bash golang/optimize-test-sharding/tests/create-pr-test.sh
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CREATE_PR="${SCRIPT_DIR}/../scripts/create-pr.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

failures=0
fail() { echo "FAIL: $*"; failures=$((failures + 1)); }
pass() { echo "ok: $*"; }
check() { # check <name> <command>...
  local name=$1
  shift
  if "$@"; then pass "$name"; else fail "$name"; fi
}

# A fake gh that logs "GH_TOKEN=<token> <args>" and prints a pull request URL for `pr create`.
mkdir "$WORK/bin"
cat > "$WORK/bin/gh" <<'FAKE'
#!/usr/bin/env bash
echo "GH_TOKEN=${GH_TOKEN:-} $*" >> "$GH_LOG"
if [[ "$1 $2" == "pr create" ]]; then echo "https://github.com/example/repo/pull/7"; fi
FAKE
chmod +x "$WORK/bin/gh"

# setup — a fresh remote and a clone with an uncommitted change to the configuration file.
setup() {
  rm -rf "$WORK/remote.git" "$WORK/repo"
  git init -q --bare "$WORK/remote.git"
  git init -q -b main "$WORK/repo"
  (
    cd "$WORK/repo" || exit 1
    git config user.name seed
    git config user.email seed@example.com
    git remote add origin "$WORK/remote.git"
    mkdir .github
    echo "salt: old" > .github/test-shard.yml
    git add . && git commit -q -m seed && git push -q origin main
    echo "salt: new" > .github/test-shard.yml
  )
  : > "$WORK/gh.log"
  : > "$WORK/output"
}

run_script() { # run_script — environment from the caller, run in the clone
  (
    cd "$WORK/repo" || exit 1
    PATH="$WORK/bin:$PATH" GH_LOG="$WORK/gh.log" GITHUB_OUTPUT="$WORK/output" \
      BRANCH=auto/test TITLE="Update salt" BODY="Generated." CONFIG_FILE=.github/test-shard.yml \
      USER_NAME=bot USER_EMAIL=bot@example.com GH_TOKEN=author-token "$@" \
      bash "$CREATE_PR" 2> "$WORK/stderr"
  )
  status=$?
}

remote_branch_exists() { git --git-dir="$WORK/remote.git" rev-parse --verify -q refs/heads/auto/test > /dev/null; }

# Defaults: push the branch with the change and open a pull request, nothing more.
setup
run_script env
check "succeeds" test $status -eq 0
check "pushes the branch" remote_branch_exists
check "commits with the title" test "$(git --git-dir="$WORK/remote.git" log -1 --format=%s auto/test)" = "Update salt"
check "commits as the configured user" test "$(git --git-dir="$WORK/remote.git" log -1 --format=%an auto/test)" = "bot"
check "commits the configuration change" test "$(git --git-dir="$WORK/remote.git" show auto/test:.github/test-shard.yml)" = "salt: new"
check "opens the pull request" grep -q '^GH_TOKEN=author-token pr create --title Update salt --body Generated.$' "$WORK/gh.log"
check "sets the pr_url output" grep -q '^pr_url=https://github.com/example/repo/pull/7$' "$WORK/output"
check "does not merge by default" test "$(grep -c 'pr merge' "$WORK/gh.log")" -eq 0
check "does not approve by default" test "$(grep -c 'pr review' "$WORK/gh.log")" -eq 0

# Auto-merge and approval, the latter with its own token.
setup
run_script env AUTO_MERGE=squash APPROVE_TOKEN=approver-token
check "enables auto-merge" grep -q '^GH_TOKEN=author-token pr merge https://github.com/example/repo/pull/7 --auto --squash$' "$WORK/gh.log"
check "approves with its own token" grep -q '^GH_TOKEN=approver-token pr review --approve https://github.com/example/repo/pull/7$' "$WORK/gh.log"

# An invalid merge method is rejected before anything is pushed.
setup
run_script env AUTO_MERGE=fast-forward
check "rejects an invalid merge method" test $status -ne 0
check "names the merge method problem" grep -q 'pr-auto-merge must be squash, merge, or rebase' "$WORK/stderr"
if remote_branch_exists; then fail "pushes nothing for an invalid merge method"; else pass "pushes nothing for an invalid merge method"; fi

# A branch left by a previous run is replaced.
setup
run_script env
(cd "$WORK/repo" && git checkout -q main && git branch -q -D auto/test)
echo "salt: newer" > "$WORK/repo/.github/test-shard.yml"
: > "$WORK/gh.log"
run_script env
check "replaces the previous branch" test "$(git --git-dir="$WORK/remote.git" show auto/test:.github/test-shard.yml)" = "salt: newer"

if [[ $failures -ne 0 ]]; then
  echo "$failures test(s) failed"
  exit 1
fi
