/**
 * The idle rule of a slot holder (HEY-506): a run whose caller and all it started have used next to no CPU for `IDLE_MS` in a row is ended, as at the ceiling.
 * The rule is a part of the watch's `sh` ({@link IDLE_FUNCTIONS}), so both kinds of holder have it.
 */
import { join } from "node:path";

import type { IdleArgumentsInput, IdleRun } from "./idle-holder.types.ts";
import { textOf } from "./suite-slot-record.ts";
import { IDLE_ENDS_LOG, NAMED_RUN, ON_LEASE_PREFIX, WAITING_PREFIX } from "./suite-slot-record/slot-folder.ts";
import { span } from "./suite-slot-wait-report.ts";

/** How long a holder may do nothing before it is ended. There is no environment override, which a hung run could inherit. */
export const IDLE_MS = 180_000;
/** The most seconds between two looks of the watch at what the run used. */
const MAX_LOOK_SECONDS = 15;
/** How many looks a short idle time, a test's, is cut into. */
const LOOKS_PER_IDLE = 12;
const MS_PER_SECOND = 1000;
/** `stat` counts CPU in ticks of 10 ms: the floor of 0.6 s, and 1% of one core is one tick a second. These are the marks of a stalled command (HEY-367). */
const FLOOR_TICKS = 60;

/**
 * `sh` functions of the watch. `stands_idle` looks at the tree of `$caller` and answers whether it has stood idle for `$idle` seconds; it needs `$idle`, `$limit`, `$look`,
 * `$dir` (the slot folder) and `$up`, the clock in seconds. The idle time starts again when the tree used more than `$limit` ticks or its sum fell (a process ended), when
 * a thread of it runs or waits for the disk (`R`, `D`), waits for a slot or a lease it has named, is frozen, or when the watch itself was not run for more than two looks.
 * The watch and its children are no part of the tree.
 */
export const IDLE_FUNCTIONS = `proc=/proc; cgroups=/sys/fs/cgroup
walk() {
  for file in "$proc/$1"/task/*/children; do
    kids=; read -r kids 2>/dev/null < "$file"
    for kid in $kids; do
      if [ "$kid" != "$$" ]; then tree="$tree $kid"; walk "$kid"; fi
    done
  done
}
waits_for_named() {
  started=; { IFS='\t' read -r _ started _ < "$dir/${WAITING_PREFIX}$1"; } 2>/dev/null
  [ "$started" = "$2" ] && return 0
  started=; { read -r started < "$dir/${ON_LEASE_PREFIX}$1"; } 2>/dev/null
  [ "$started" = "$2" ]
}
runs_or_reads_disk() {
  for file in "$proc/$1"/task/*/stat; do
    thread=; { read -r thread < "$file"; } 2>/dev/null
    case \${thread##*) } in R*|D*) return 0 ;; esac
  done
  return 1
}
is_frozen() {
  group=; { while read -r line; do case $line in 0::*) group=\${line#0::} ;; esac; done < "$proc/$1/cgroup"; } 2>/dev/null
  [ -n "$group" ] || return 1
  { while read -r key value; do [ "$key $value" = "frozen 1" ] && return 0; done < "$cgroups$group/cgroup.events"; } 2>/dev/null
  return 1
}
look_at() {
  read -r stat 2>/dev/null < "$proc/$1/stat" || return 0
  pid=$1
  set -f; set -- \${stat##*) }; set +f
  sum=$((sum + \${12} + \${13} + \${14} + \${15}))
  if runs_or_reads_disk "$pid" || waits_for_named "$pid" "\${20}" || is_frozen "$pid"; then busy=1; fi
}
stands_idle() {
  tree="$caller"; walk "$caller"; sum=0; busy=0
  for each in $tree; do look_at "$each"; done
  if [ -z "$base" ] || [ "$busy" = 1 ] || [ $((up - looked)) -gt $((2 * look)) ] || [ "$sum" -lt "$last" ] || [ $((sum - base)) -gt "$limit" ]; then base=$sum; base_at=$up; fi
  last=$sum; looked=$up
  [ $((up - base_at)) -ge "$idle" ]
}`;

/** What a run is told when it is ended idle: its `slot`, the `idleMs` it did nothing for, and its `label`. */
export const idleMessage = ({ slot, idleMs, label }: IdleArgumentsInput): string =>
  `suite-slots: this run ${slot === NAMED_RUN ? "of named test files" : `held slot ${slot} and`} used next to no CPU for ${span(idleMs)}, so it is being ended to let others run (HEY-506): ${label}; the test files that had not finished are named in the run's VERDICT line below; no such line means the run is red`;

/** The positional arguments the idle rule reads of `run`: the idle seconds, the seconds between looks, the ticks allowed in the idle time, and the message. */
export function idleArguments(run: IdleArgumentsInput): string[] {
  const seconds = Math.ceil(run.idleMs / MS_PER_SECOND);
  const look = Math.min(MAX_LOOK_SECONDS, Math.max(1, Math.floor(seconds / LOOKS_PER_IDLE)));
  return [String(seconds), String(look), String(FLOOR_TICKS + seconds), idleMessage(run)];
}

/** Whether `idle-ends.log` says that the holder of `run` was ended idle. */
export function endedIdle(run: IdleRun): boolean {
  return textOf(join(run.slotDir, IDLE_ENDS_LOG)).split("\n").map((line) => line.split("\t")).some(([at, pid, , slot]) =>
    Number(pid) === run.pid && slot === String(run.slot) && Date.parse(at) >= run.since);
}
