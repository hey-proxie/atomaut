#!/usr/bin/env bash
# HEY-235: kill a real run of suite-slot-hold.e2e.test.ts inside the exit case's stopped section; the stopped holder
# must be resumed (by the detached resumer) and exit by itself. Every wait is bounded.
set -u
log=$(mktemp)
pid=""
holder=""
cleanup() {
  [ -n "$pid" ] && kill -KILL -- "-$pid" 2>/dev/null
  [ -n "$holder" ] && kill -KILL "$holder" 2>/dev/null
  rm -f "${log:?}"
}
trap cleanup EXIT
# The run's own session is $pid (setsid). The test's worker points TMPDIR at a directory of its own, so the holder is
# found by its parent: a stopped `lock=` shell whose parent (the stub run) is in that session.
find_stopped_holder() {
  ps -eo pid=,ppid=,sid=,stat=,args= | awk -v s="$pid" '
    { sid[$1] = $3; ppid[$1] = $2; st[$1] = $4; a[$1] = $0 }
    END { for (p in a) if (st[p] ~ /^T/ && a[p] ~ /lock=/ && sid[ppid[p]] == s) { print p; exit } }'
}
# The case waits 20 s inside its stopped section; the run first waits for a suite slot if both are held.
SUITE_SLOT_HOLD_TEST_STOP_MS=20000 setsid pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/suite-slot-hold.e2e.test.ts -t "a normal exit frees it at once" >"$log" 2>&1 &
pid=$!
for _ in $(seq 1 1200); do
  holder=$(find_stopped_holder)
  [ -n "$holder" ] && break
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.5
done
[ -n "$holder" ] || { echo "FAIL control: the run never had a stopped holder"; tail -20 "$log"; exit 1; }
kill -KILL -- "-$pid"
sleep 1
case "$(ps -o stat= -p "$holder")" in T*) ;; *) echo "FAIL control: the kill did not leave a stopped holder behind"; exit 1 ;; esac
echo "killed the run inside the stop; holder $holder left stopped"
for _ in $(seq 1 90); do
  kill -0 "$holder" 2>/dev/null || { echo "PASS: the holder was resumed and exited"; holder=""; exit 0; }
  sleep 1
done
echo "FAIL: holder $holder still alive after the resume window: $(ps -o pid=,stat=,args= -p "$holder")"; exit 1
