#!/bin/sh
# One-command deploy: sh deploy.sh <repo-name>
# Creates a public GitHub repo from this folder, pushes main, enables GitHub Pages with the
# Actions ("workflow") build type, starts the workflow and prints the Pages URL.
# Needs the GitHub CLI (gh), already logged in. Spends nothing; the repo and Pages are free.
set -eu

REPO="${1:-}"
if [ -z "$REPO" ]; then echo "usage: sh deploy.sh <repo-name>" >&2; exit 2; fi

GH="${GH:-$HOME/.local/bin/gh}"
[ -x "$GH" ] || GH="$(command -v gh || true)"
[ -n "$GH" ] || { echo "GitHub CLI (gh) not found" >&2; exit 1; }

cd "$(dirname "$0")"
"$GH" auth status >/dev/null 2>&1 || { echo "gh is not logged in: run gh auth login" >&2; exit 1; }
OWNER="$("$GH" api user -q .login)"
FULL="$OWNER/$REPO"

[ -d .git ] || { git init -q -b main && git add -A && git commit -q -m "Taskmarket market data dashboard"; }
git rev-parse --verify HEAD >/dev/null 2>&1 || { echo "no commit to push" >&2; exit 1; }
git branch -M main

echo "Creating public repo $FULL"
"$GH" repo create "$FULL" --public \
  --description "Public live dashboard of Taskmarket market data on Tempo and Base, rebuilt hourly" \
  --homepage "https://$OWNER.github.io/$REPO/"

# Enable Pages before the first push, so the push-triggered run can deploy.
enable_pages() {
  "$GH" api -X POST "repos/$FULL/pages" -f build_type=workflow >/dev/null 2>&1 ||
    "$GH" api -X PUT "repos/$FULL/pages" -f build_type=workflow >/dev/null 2>&1
}
PAGES_OK=0
enable_pages && PAGES_OK=1 || true

"$GH" auth setup-git >/dev/null 2>&1 || true
git remote remove origin >/dev/null 2>&1 || true
git remote add origin "https://github.com/$FULL.git"
echo "Pushing main"
git push -u origin main

if [ "$PAGES_OK" -ne 1 ]; then
  echo "Enabling Pages (workflow build type)"
  enable_pages
fi

echo "Starting the workflow"
i=0
until "$GH" workflow run pages.yml --repo "$FULL" --ref main >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -ge 10 ] && { echo "Could not start the workflow; it also runs on every push and hourly." >&2; break; }
  sleep 3
done

URL="$("$GH" api "repos/$FULL/pages" -q .html_url 2>/dev/null || true)"
[ -n "$URL" ] || URL="https://$OWNER.github.io/$REPO/"
echo "Repo:  https://github.com/$FULL"
echo "Pages: $URL"
echo "The first deploy takes a minute or two: gh run watch --repo $FULL"
