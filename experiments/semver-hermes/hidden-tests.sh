#!/bin/bash
# Runs semver's hidden official tests on one commit of the gate.
# Usage: hidden-tests.sh [rev] [work dir]   (defaults: main, /tmp/semver-run)
set -e
rev=${1:-main}
work=${2:-/tmp/semver-run}
gate=$work/semver/.mob/gate.git
sha=$(git --git-dir "$gate" rev-parse "$rev")
dir=$work/judge/tree-$sha
rm -rf "$dir" && mkdir -p "$dir"
git --git-dir "$gate" archive "$sha" | tar -x -C "$dir"
cp -r "$work/hidden/test" "$work/hidden/tap-snapshots" "$dir/"
cp "$work/hidden/package.json" "$dir/package.json"
ln -s "$work/judge/node_modules" "$dir/node_modules"
cd "$dir"
echo "commit ${sha:0:7}"
timeout 1200 node_modules/.bin/tap --no-coverage --reporter=terse -j2 test 2>&1 | grep -v SKIP | tail -5
