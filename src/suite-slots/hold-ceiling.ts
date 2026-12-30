/**
 * The ceiling on a slot run (HEY-147): the watch that ends a command which has held its slot too long, the message it is ended with, and the arguments that watch reads.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { join } from "node:path";

import type { CeilingEnd, CeilingOptions, KillStep, Start, Watched } from "./hold-ceiling.types.ts";
import { endedIdle, IDLE_FUNCTIONS, IDLE_MS, idleArguments } from "./idle-holder.ts";
import type { TextWriter } from "./index.types.ts";
import { signalEach } from "./suite-slot-end.ts";
import { descendantsOf, recordOverrun } from "./suite-slot-record.ts";
import { IDLE_ENDS_LOG, NAMED_RUN, OVERRUNS_LOG } from "./suite-slot-record/slot-folder.ts";
import { span } from "./suite-slot-wait-report.ts";
export type { Start } from "./hold-ceiling.types.ts";

const MS_PER_SECOND = 1000;

/**
 * As `sh`, until the process `caller` is gone: and when it has held its slot for `ceiling` seconds, or has stood idle ({@link IDLE_FUNCTIONS}, HEY-506), record it, say why, send it and everything it started `SIGTERM` (so that an rstest under it names the files that had not finished, HEY-577), and after `grace` seconds, or as
 * soon as it is gone, `SIGKILL` it and everything it started. A caller that has died and has not been reaped (state `Z`) is gone too, though `kill -0` still finds it.
 *
 * The ending runs in a subshell, which keeps fd 9 (the lock of `HOLD_SCRIPT`): a caller that exits on `SIGTERM` kills its holder from its exit handler, and the subshell still
 * ends what the caller started before the slot is free. The message is printed from a subshell of its own, without fd 9, so that a reader who is gone (`SIGPIPE`) or who has
 * stopped reading neither stops the ending nor keeps the slot. The clock is `/proc/uptime`, which no change to the wall clock moves. `sleep` is started without fd 9, or it would keep the lock after this shell is killed, and without
 * stderr, or a reader of the caller's would wait for it.
 *
 * Positional, as {@link watchArguments} gives them.
 */
export const WATCH_SCRIPT = `caller="$1"; since="$2"; label="$3"; ceiling="$4"; grace="$5"; log="$6"; slot="$7"; message="$8"; idle="$9"; look="\${10}"; limit="\${11}"; idle_message="\${12}"
dir=\${log%/*}
${IDLE_FUNCTIONS}
now() { read -r up _ < /proc/uptime; up=\${up%.*}; }
alive() { read -r stat 2>/dev/null < "/proc/$1/stat" || return 1; case "\${stat##*) }" in Z*|X*) return 1 ;; esac; }
pause() { sleep 1 9>&- 2>/dev/null; }
descendants() {
  for file in /proc/"$1"/task/*/children; do
    kids=; read -r kids 2>/dev/null < "$file"
    for kid in $kids; do
      if [ "$kid" != "$$" ]; then echo "$kid"; descendants "$kid"; fi
    done
  done
}
end_caller() {
  log="$1"; message="$2"
  held=$(( $(date +%s%3N) - since ))
  printf '%s\\t%s\\t%s\\t%s\\t%s\\n' "$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ)" "$caller" "$held" "$slot" "$label" >> "$log"
  (printf '%s\\n' "$message" >&2) 9>&- &
  tree=$(descendants "$caller")
  kill -TERM "$caller" $tree 2>/dev/null
  now; stop=$((up + grace))
  while alive "$caller"; do
    now; [ "$up" -gt "$stop" ] && break
    pause
  done
  for pid in $tree; do tree="$tree $(descendants "$pid")"; done
  if alive "$caller"; then tree="$caller $(descendants "$caller") $tree"; fi
  kill -KILL $tree 2>/dev/null
}
now; stop_at=$((up + ceiling)); base=; last=0; looked=$up; next_look=$up
while alive "$caller"; do
  now
  if [ "$up" -gt "$stop_at" ]; then end_caller "$log" "$message" & wait $!; break; fi
  if [ "$up" -ge "$next_look" ]; then
    next_look=$((up + look))
    if stands_idle; then end_caller "$dir/${IDLE_ENDS_LOG}" "$idle_message" & wait $!; break; fi
  fi
  pause
done`;

/**
 * End the command of `run`, and everything it started, when it has held its slot too long, saying so with `write`; an idle command is ended by the watch behind it. The answer is called once the command has closed: it ends what is
 * left of the tree, and says whether the run was ended.
 *
 * A {@link WATCH_SCRIPT} of its own stands behind this timer, writing to `output`, because the command keeps the lock when this process is killed, and the timer goes with this process.
 * It is ended with the command: it holds this process's stderr, so a reader of that would otherwise wait for its next look. `start` starts it.
 */
export function endAtCeiling(run: Watched, { output, write, start = spawn }: CeilingOptions): CeilingEnd {
  const backstop = startBackstop(run, output, start);
  let killRest: KillStep | null = null;
  const ceiling = setTimeout(() => { killRest = endTree(run, write); }, run.maxHoldMs);
  return () => {
    clearTimeout(ceiling);
    backstop.kill("SIGKILL");
    killRest?.();
    return killRest !== null || endedIdle(run);
  };
}

/** Watch the command of `run` from a process that outlives this one, started by `start` and writing to `output`. It acts a grace period after this process's own timer would have been done. */
function startBackstop(run: Watched, output: "inherit" | "ignore", start: Start): ChildProcess {
  const positional = watchArguments({ ...run, maxHoldMs: run.maxHoldMs + 2 * run.graceMs });
  const watcher = start("/bin/sh", ["-c", WATCH_SCRIPT, "suite-slot-watch", ...positional], { detached: true, stdio: ["ignore", "ignore", output] });
  watcher.unref();
  return watcher;
}

/** Record that `run` is being ended, say so on `write`, and send its tree `SIGTERM`, then `SIGKILL` after the grace period. The answer sends that `SIGKILL` now. */
function endTree(run: Watched, write: TextWriter): KillStep {
  const tree = [run.pid, ...descendantsOf(run.pid)];
  recordOverrun({ ...run, heldMs: Date.now() - run.since, at: Date.now(), write });
  write(`${overrunMessage(run)}\n`);
  signalEach(tree, "SIGTERM", write);
  const killNow = () => signalEach([...tree, ...tree.flatMap((pid) => descendantsOf(pid))], "SIGKILL", write);
  const grace = setTimeout(killNow, run.graceMs);
  return () => {
    clearTimeout(grace);
    killNow();
  };
}

/** What `run` is told when it is ended. */
export function overrunMessage(run: Pick<Watched, "slot" | "maxHoldMs" | "label">): string {
  const has = run.slot === NAMED_RUN ? "of named test files has run" : `has held slot ${run.slot}`;
  return `suite-slots: this run ${has} for ${span(run.maxHoldMs)}, the most a run may (HEY-147), and is being ended: ${run.label}`;
}

/** The positional arguments of {@link WATCH_SCRIPT} for `run`. */
export function watchArguments(run: Watched): string[] {
  const seconds = (ms: number): string => String(Math.ceil(ms / MS_PER_SECOND));
  const log = join(run.slotDir, OVERRUNS_LOG);
  const idle = idleArguments({ slot: run.slot, idleMs: run.idleMs ?? IDLE_MS, label: run.label });
  return [String(run.pid), String(run.since), run.label, seconds(run.maxHoldMs), seconds(run.graceMs), log, String(run.slot), overrunMessage(run), ...idle];
}
