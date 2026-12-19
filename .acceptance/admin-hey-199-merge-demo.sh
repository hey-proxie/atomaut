#!/usr/bin/env bash
# usage: admin-hey-199-merge-demo.sh <revision> <conflict|clean>
# Branches twice from <revision> in a scratch clone, appends a different multi-line test block to
# src/ticket-mode/settings.test.ts on each, merges one into the other, and exits 0 only when the
# outcome (a reported conflict with markers, or a clean merge) is the one named.
set -eu
rev=$1
want=$2
repo=$(git rev-parse --show-toplevel)
T=$(mktemp -d)
trap 'rm -rf "${T:?}"' EXIT
git clone -q "$repo" "${T:?}/r"
cd "${T:?}/r"
git checkout -q -b a "$rev"
git checkout -q -b b "$rev"
for n in a b; do
  git checkout -q "$n"
  printf '\ntest("appended %s", () => {\n  assert.equal(1, 1);\n});\n' "$n" >> src/ticket-mode/settings.test.ts
  git -c user.name=demo -c user.email=demo@example.invalid commit -qam "add $n"
done
status=0
git -c user.name=demo -c user.email=demo@example.invalid merge -q --no-edit a >/dev/null 2>&1 || status=$?
markers=no
grep -qE '^(<<<<<<<|>>>>>>>)' src/ticket-mode/settings.test.ts && markers=yes
echo "merge exit $status, conflict markers: $markers"
case "$want:$status:$markers" in
  conflict:1:yes | clean:0:no) exit 0 ;;
  *) exit 1 ;;
esac
