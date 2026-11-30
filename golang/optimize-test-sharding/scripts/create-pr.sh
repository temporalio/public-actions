#!/usr/bin/env bash
# Pushes the changed sharding configuration to a branch, opens a pull request, and optionally
# enables auto-merge and approves it.
#
# Environment: BRANCH, TITLE, BODY, CONFIG_FILE, USER_NAME, USER_EMAIL, GITHUB_OUTPUT (all
# required), AUTO_MERGE (squash, merge, or rebase), APPROVE_TOKEN. GH_TOKEN authorizes pushing
# and creating the pull request. Run it from the checkout.
set -euo pipefail

: "${BRANCH:?}" "${TITLE:?}" "${BODY:?}" "${CONFIG_FILE:?}" "${USER_NAME:?}" "${USER_EMAIL:?}" "${GITHUB_OUTPUT:?}"
auto_merge="${AUTO_MERGE:-}"
approve_token="${APPROVE_TOKEN:-}"

case "$auto_merge" in
  "" | squash | merge | rebase) ;;
  *)
    echo "pr-auto-merge must be squash, merge, or rebase, got: ${auto_merge}" >&2
    exit 1
    ;;
esac

# Delete remote branch if it exists from a previous run.
# This will also close a previous, stuck PR if it exists.
git push origin --delete "$BRANCH" 2>/dev/null || true

git config --local user.name "$USER_NAME"
git config --local user.email "$USER_EMAIL"

git checkout -b "$BRANCH"
git add "$CONFIG_FILE"
git commit -m "$TITLE"
git push origin "$BRANCH"

pr_url=$(gh pr create --title "$TITLE" --body "$BODY")
echo "pr_url=${pr_url}" >> "$GITHUB_OUTPUT"

if [[ -n "$auto_merge" ]]; then
  gh pr merge "$pr_url" --auto "--${auto_merge}"
fi
if [[ -n "$approve_token" ]]; then
  GH_TOKEN="$approve_token" gh pr review --approve "$pr_url"
fi
