#!/usr/bin/env bash
# HEY-235: the resumer command of suite-slot-hold.test.ts frees a stopped holder whose owner was killed.
set -eu
sleep 60 >/dev/null 2>&1 & owner=$!
sh -c 'while kill -0 "$1" 2>/dev/null; do sleep 0.2; done' x "$owner" >/dev/null 2>&1 & holder=$!
sleep 0.5
kill -STOP "$holder"
# CONTROL: with no resumer, the stopped holder stays stopped after its owner is killed.
kill -KILL "$owner"; wait "$owner" 2>/dev/null || true; sleep 1
case "$(ps -o stat= -p "$holder")" in T*) ;; *) echo "FAIL control: holder not stopped"; exit 1 ;; esac
# The resumer, as the test spawns it, with a 2 s delay.
setsid sh -c 'sleep "$1"; kill -CONT "$0" 2>/dev/null' "$holder" 2 >/dev/null 2>&1 &
for _ in $(seq 1 20); do
  ps -p "$holder" >/dev/null 2>&1 || { echo "PASS: resumed, saw its owner gone, exited"; exit 0; }
  sleep 0.5
done
kill -KILL "$holder"; echo "FAIL: still stopped after the resume delay"; exit 1
