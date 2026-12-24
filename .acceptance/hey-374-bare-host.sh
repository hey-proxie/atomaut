#!/usr/bin/env bash
# HEY-374: runs the real programs on a bare host file. `clones` stays empty: with a clone in it, `ticket:serve` starts a real board.
set -euo pipefail
dir="$(mktemp -d)"
trap 'rm -rf "${dir:?}"' EXIT
mkdir -p "$dir/.atomaut"
printf '{"schema":1,"home":"%s","clones":{}}\n' "$dir" > "$dir/.atomaut/host.json"
for cmd in messaging:listen messaging:watch ticket:watchdog "ticket:serve --no-open" "ticket:ui --no-open"; do
  # shellcheck disable=SC2086 -- the command and its flag are two words
  env -i PATH="$PATH" HOME="$dir" ATOMAUT_HOST="$dir/.atomaut/host.json" ATOMAUT_REFUSED_EXIT=0 timeout 60 node src/bin.ts $cmd > "$dir/out" 2>&1 || { echo "$cmd failed"; cat "$dir/out"; exit 1; }
  if grep '^    at ' "$dir/out"; then echo "$cmd printed a stack trace"; exit 1; fi
  echo "$cmd: exit 0, no stack trace"
done
