#!/bin/bash
# Prepares semver 7.8.6 for a Mob run: hides the official tests, adds the
# contract, and runs mob init. Usage: setup.sh [work dir]   (default /tmp/semver-run)
set -e
here=$(cd "$(dirname "$0")" && pwd)
work=${1:-/tmp/semver-run}
mkdir -p "$work" && cd "$work"
git clone -q --branch v7.8.6 --depth 1 https://github.com/npm/node-semver.git upstream
mkdir hidden && mv upstream/test upstream/tap-snapshots hidden/ && cp upstream/package.json hidden/
rm -rf upstream/.git && mv upstream semver && cd semver
# semver's .gitignore hides every file it does not list; let Mob's files through.
printf '\n# Mob\n!/mob.config.mjs\n!/mob.inputs.json\n!/AGENTS.md\n' >> .gitignore
cp "$here/mob.config.mjs" "$here/mob.inputs.json" .
git init -q -b main && git add -A && git commit -qm "semver 7.8.6 (official tests removed)"
mob init --bugs=300
# The hidden tests need tap; install it beside them, never inside the swarm's repo.
mkdir -p "$work/judge" && cp "$work/hidden/package.json" "$work/judge/"
(cd "$work/judge" && npm install -q --no-audit --no-fund --ignore-scripts tap@16)
