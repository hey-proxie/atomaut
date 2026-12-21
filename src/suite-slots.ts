// @ts-check
// A HOST-WIDE LIMIT ON CONCURRENT FULL TEST SUITES (a11ign/a11ign#3536, chairman via `ceo`, 2026-10-04).
//
// **NOTHING LIMITED HOW MANY FULL SUITES RAN AT ONCE, SO EVERY ENGINEER'S RUN SLOWED EVERY OTHER ONE.** `sar -q` over 36 samples had the 1-minute load at a median of 26.60 on 16
// cores and over 16 in 26 of them; at 21:35Z it read 98 with 94 `tsx` test processes alive, and one gate tick took 6 min 44 s. A suite is a whole `node --test` run (Node starts one
// process per test file, up to the available parallelism less one) and `pnpm run verify` runs two long steps side by side, so the number of suites at a moment was the number of
// engineers that happened to be verifying. This is the one place that says how many may.
//
// **A SLOT IS A LOCK FILE THE KERNEL HOLDS, BECAUSE THE KERNEL ALREADY HAS A COUNTING LOCK.** `flock(1)` takes an advisory lock on `slot-<n>.lock` and it is kept for as long as the command that
// inherited it lives. A holder that is killed, however it is killed, releases it with no clean-up: that is why this is a lock and not a counter file, which a SIGKILL would leave
// at "held" forever. Nothing here writes a number that has to be put back.
//
// **THE LOCK TRAVELS WITH THE COMMAND AND NOT WITH THIS PROCESS.** The command is `exec`ed by a shell that took the lock on its own fd (`HOLDER_SCRIPT`), so the process holding the lock IS
// the suite, a signal this module forwards reaches the suite, and killing this wrapper's parent does not free a slot a suite is still using.
//
// **A WAITING SUITE WAITS, AND SAYS SO (#51: a queued run that prints nothing reads as a hang).** The third contender polls every `WAIT_POLL_MS`, prints once at the start which slots are
// held, by what and for how long, and then every `WAIT_REPORT_MS`. It is not FIFO: whoever polls first after a release takes the slot, which is fair enough at two slots and a
// minute-scale suite, and a queue would need a second piece of state a killed waiter could leave behind.
//
// **A WAIT IS RECORDED, BECAUSE THE MESSAGE ABOVE DIES WITH THE WAITER (a11ign/a11ign#3664, found reading #3608).** It goes to the waiting suite's own stderr, so afterwards nobody could read whether a
// third contender ever queued, which is the only way to tell whether the slot count was the limit. A run that had to wait appends ONE line to `waits.log` in the slot directory when it gets
// its slot: when, the waiter's pid and cwd, how long it waited, the slot, the label. A file and not the journal: `systemd-cat` exists, but the record has to be isolated per slot
// directory (a test, `SLOT_DIR_ENV`), readable by whoever reads the locks beside it, and not rotated away. A run that never waited writes nothing, and a waiter that is killed while waiting writes
// nothing either (the line is written on acquire), which is a gap and not a claim that nobody waited.
//
// **EVERY SUITE RUNS AT `nice -n 15 ionice -c 3` (chairman, 2026-10-04T21:40Z)**, so the gate, the listener and the seats always win the CPU and the disk. Both values are named below and
// nothing else in either repository spells them.
//
// **A MISSING TOOL IS A REFUSAL, NEVER A SILENT RUN WITHOUT THE LIMIT.** If `flock`, `nice` or `ionice` is not on PATH, nothing runs and the message names it: a limit that quietly does not apply
// is worse than no limit, because everyone believes it does.
//
// **A RUNNER IS NOT THIS HOST.** With `CI` set the command runs as it is: no slot and no renice.
//
// THE TWO ENTRY POINTS: `pnpm run verify` (the project's `scripts/verify.mjs` calls {@link runUnderSlot} on ITSELF, so the whole run takes one slot however many steps it runs beside each
// other), and the full atomaut suite, `node src/suite-slots.ts suite`, which did not exist as one command. `node src/suite-slots.ts run -- <command>` is the same for any other full run. An rstest run of this repository takes its slot from its own config instead (`src/suite-slot-hold.ts`, HEY-55).

import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, appendFileSync, constants, mkdirSync, readFileSync } from "node:fs";
import { constants as osConstants } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { descendantsOf, labelWithTicket, lockFileOf, OVERRUNS_LOG, recordOverrun, recordRun, SLOT_ENV, WAITS_LOG } from "./suite-slot-record.ts";

/** How many full suites may run at once on this host. DERIVED, and changed only by a reading: 16 cores, load over 16 in 26 of 36 `sar` samples with 4 to 14 test processes alive, and one full suite measured at 5 children at one moment. */
export const SLOT_COUNT = 2;
/** `nice -n`: added to the caller's own niceness, so a suite is always at least this far behind the gate. */
export const NICE_LEVEL = 15;
/** `ionice -c`: 3 is the idle class, which gets the disk only when nobody else wants it. */
export const IONICE_CLASS = 3;
/** How often a waiting suite tries the slots again. */
export const WAIT_POLL_MS = 1000;
/** How often a waiting suite says it is still waiting. */
export const WAIT_REPORT_MS = 60_000;
/**
 * The most a run may hold a slot (HEY-147: two hung runs outlived three days, and two holding slots would have stopped every test run on the host). A run still going then is ended,
 * with everything it started, and `overruns.log` says so. About 15 times the longest wait `waits.log` had recorded, 248 s. There is no environment override, which a hung run could inherit.
 */
export const MAX_HOLD_MS = 3_600_000;
/** How long a run that is being ended has after `SIGTERM` before it is sent `SIGKILL`. */
export const END_GRACE_MS = 30_000;
export { SLOT_ENV, WAITS_LOG };
/** Names the directory holding the slots, for a test or an operator; by default a directory under `/tmp` (see {@link slotDirectory}). */
export const SLOT_DIR_ENV = "ATOMAUT_SUITE_SLOT_DIR";
/**
 * The one place every caller on the host can write, which is why the slots live there: a reviewer's `codex sandbox` with `writable_roots = ["/tmp"]` has a read-only home, so slots under
 * `~/.cache` refused it (`Read-only file system`, a11ign/a11ign#3935, found on #3932). A LITERAL `/tmp`, never `os.tmpdir()`: that honours `TMPDIR`, and a caller that points `TMPDIR` at a private
 * directory (a sandbox must) would get a private slot directory and so a limit of its own, which is the one thing the slots exist to prevent.
 */
const SHARED_TMP = "/tmp";
/** `flock`'s own exit code for "the lock is held" (`--conflict-exit-code`): a command that exits it is still told apart, because `held` is read from the command having started, not from this code. */
export const CONFLICT_EXIT = 200;
/** What the holder script exits when the lock file cannot be opened: a refusal, and not a held slot. */
export const REFUSED_EXIT = 201;
/** Owner only: the directory sits in a world-writable `/tmp`, and nobody else has a reason to take or read a slot. */
export const SLOT_DIR_MODE = 0o700;
const LABEL_LIMIT = 120;
const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const SIGNAL_EXIT_BASE = 128;
const SIGNALS = (["SIGINT", "SIGTERM", "SIGHUP"] as const);

/**
 * What runs in place of the command, as `sh`: open the slot's lock file on fd 9 and take `flock` on it (`flock -n 9`, so a held slot is exit 200 and nothing else happens), record who
 * holds the slot (read by a waiter), say "held" on fd 3 (the one thing that tells the parent the command started, which no exit code can), close fd 3 so the command does not inherit it,
 * and `exec` the command under `nice` and `ionice`. **THE LOCK IS ON THE OPEN FILE DESCRIPTION, WHICH THE `exec`ED COMMAND KEEPS**, so the process holding the slot IS the command: a signal
 * sent to it reaches the suite, and the slot is freed by the command's death and by nothing else. (`flock <file> <command>` forks, and the parent that a SIGTERM reaches is not the suite.)
 * Positional: lock file, since, label, flock, nice, level, ionice, class.
 */
const HOLDER_SCRIPT = `lock="$1"; since="$2"; label="$3"; flock="$4"; nice="$5"; level="$6"; ionice="$7"; class="$8"; shift 8
exec 9>>"$lock" || exit ${REFUSED_EXIT}
"$flock" --nonblock --conflict-exit-code ${CONFLICT_EXIT} 9 || exit $?
printf '%s\\t%s\\t%s\\n' "$$" "$since" "$label" > "$lock"
echo held >&3
exec 3>&-
exec "$nice" -n "$level" "$ionice" -c "$class" "$@"`;

/**
 * As `sh`, until the process `caller` is gone: and when it has held its slot for `ceiling` seconds, record it, say `message`, send it `SIGTERM`, and after `grace` seconds, or as
 * soon as it is gone, `SIGKILL` it and everything it started. A caller that has died and has not been reaped (state `Z`) is gone too, though `kill -0` still finds it.
 *
 * The ending runs in a subshell, which keeps fd 9 (the lock of `HOLD_SCRIPT`): a caller that exits on `SIGTERM` kills its holder from its exit handler, and the subshell still
 * ends what the caller started before the slot is free. The message is printed from a subshell of its own, without fd 9, so that a reader who is gone (`SIGPIPE`) or who has
 * stopped reading neither stops the ending nor keeps the slot. The clock is `/proc/uptime`, which no change to the wall clock moves. `sleep` is started without fd 9, or it would keep the lock after this shell is killed, and without
 * stderr, or a reader of the caller's would wait for it.
 *
 * Positional, as {@link watchArguments} gives them.
 */
export const WATCH_SCRIPT = `caller="$1"; since="$2"; label="$3"; ceiling="$4"; grace="$5"; log="$6"; slot="$7"; message="$8"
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
  held=$(( $(date +%s%3N) - since ))
  printf '%s\\t%s\\t%s\\t%s\\t%s\\n' "$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ)" "$caller" "$held" "$slot" "$label" >> "$log"
  (printf '%s\\n' "$message" >&2) 9>&- &
  tree=$(descendants "$caller")
  kill -TERM "$caller" 2>/dev/null
  now; stop=$((up + grace))
  while alive "$caller"; do
    now; [ "$up" -gt "$stop" ] && break
    pause
  done
  for pid in $tree; do tree="$tree $(descendants "$pid")"; done
  if alive "$caller"; then tree="$caller $(descendants "$caller") $tree"; fi
  kill -KILL $tree 2>/dev/null
}
now; stop_at=$((up + ceiling))
while alive "$caller"; do
  now
  if [ "$up" -gt "$stop_at" ]; then end_caller & wait $!; break; fi
  pause
done`;

/** A run that holds slot `slot` in `slotDir` and is to be ended at `maxHoldMs`, with `graceMs` between `SIGTERM` and `SIGKILL`. */
export interface Watched { pid: number; slot: number; slotDir: string; label: string; since: number; maxHoldMs: number; graceMs: number }

/** Refused before anything runs, and the message names what is missing: this is the error a caller prints and exits on. */
export class SuiteSlotRefusal extends Error {}

/** @param {Record<string, string | undefined>} env @returns {boolean} true on a GitHub runner (or anything else that sets `CI`): not this host, so no slot */
const onRunner = (env: Record<string, string | undefined>): boolean => Boolean(env.CI);

/** @param {number | null} code @param {NodeJS.Signals | null} signal @returns {number} the shell's convention: the exit code, or 128 + the signal's number for a command a signal ended */
const exitStatus = (code: number | null, signal: NodeJS.Signals | null): number => (signal ? SIGNAL_EXIT_BASE + (osConstants.signals[signal] ?? 0) : (code ?? 1));

/** The status of a command that was ended at the ceiling: its own `status`, but never 0, since one that exits 0 on the `SIGTERM` did not pass. */
const endedStatus = (status: number): number => status || SIGNAL_EXIT_BASE + osConstants.signals.SIGTERM;

/** @param {string} text @returns {string} one line, cut short: what a slot's record and a waiter's message say a command is */
export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim().slice(0, LABEL_LIMIT);

/** @param {Record<string, string | undefined>} env @returns {boolean} whether this process is already running in a slot, so a script that re-runs itself under one does not do it twice */
export const insideSlot = (env: Record<string, string | undefined> = process.env): boolean => env[SLOT_ENV] !== undefined;

/** The root of this repository's checkout: where the full suite's globs are relative to. */
const TOOL_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** The full atomaut suite, as CI's `gate` runs it: every test file, one `node --test`. */
export const SUITE_COMMAND = Object.freeze({ command: process.execPath, args: ["--test", "src/**/*.test.ts"], cwd: TOOL_ROOT });

const USAGE = "usage: node src/suite-slots.ts suite                     (the full atomaut suite, in a slot)\n"
  + "       node src/suite-slots.ts run [--label=<text>] -- <command> [args...]   (any full run, in a slot)\n";

/** @param {string[]} argv @returns {Promise<number>} the exit code */
export async function main(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  try {
    if (sub === "suite" && rest.length === 0) return await runUnderSlot({ ...SUITE_COMMAND, label: "atomaut suite" });
    const split = rest.indexOf("--");
    if (sub === "run" && split >= 0 && rest[split + 1] !== undefined) {
      const label = rest.slice(0, split).find((flag) => flag.startsWith("--label="))?.slice("--label=".length);
      const unknown = rest.slice(0, split).filter((flag) => !flag.startsWith("--label="));
      if (unknown.length === 0) return await runUnderSlot({ command: rest[split + 1], args: rest.slice(split + 2), label });
    }
  } catch (error) {
    if (!(error instanceof SuiteSlotRefusal)) throw error;
    process.stderr.write(`${error.message}\n`);
    return 1;
  }
  process.stderr.write(USAGE);
  return 2;
}

/**
 * Run `command` in one of the host's slots, at `nice -n 15 ionice -c 3`, and resolve with its exit status (128 + n for a signal). The caller's environment reaches the command with
 * `SLOT_ENV` added. On a runner (`CI` set) it just runs the command. When every slot is held it WAITS, and says so at the start and then every `reportMs`. A command still running
 * at `maxHoldMs` is ended with everything it started (HEY-147), and its status is never 0.
 *
 * `now` and `sleep` are for a test, which must not wait a minute to see the minute's message, and so are `maxHoldMs` and `graceMs`.
 *
 * @param {{ command: string, args?: string[], env?: Record<string, string | undefined>, cwd?: string, label?: string, slots?: number, dir?: string,
 *   write?: (text: string) => void, output?: "inherit" | "ignore", now?: () => number, sleep?: (ms: number) => Promise<void>,
 *   pollMs?: number, reportMs?: number, maxHoldMs?: number, graceMs?: number }} run
 * @returns {Promise<number>}
 * @throws {SuiteSlotRefusal} when `flock`, `nice` or `ionice` is missing, before anything runs
 */
export async function runUnderSlot({ command, args = [], env = process.env, cwd, label, slots = SLOT_COUNT, dir, write = (text) => process.stderr.write(text),
  output = "inherit", now = Date.now, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), pollMs = WAIT_POLL_MS, reportMs = WAIT_REPORT_MS,
  maxHoldMs = MAX_HOLD_MS, graceMs = END_GRACE_MS }: {
        command: string; args?: string[]; env?: Record<string, string | undefined>; cwd?: string; label?: string; slots?: number; dir?: string;
        write?: (text: string) => void; output?: "inherit" | "ignore"; now?: () => number; sleep?: (ms: number) => Promise<void>;
        pollMs?: number; reportMs?: number; maxHoldMs?: number; graceMs?: number;
    }): Promise<number> {
  if (onRunner(env)) return await runAsIs({ command, args, env, cwd, output });
  const tools = requiredTools(env);
  const slotDir = dir ?? slotDirectory(env);
  mkdirSync(slotDir, { recursive: true, mode: SLOT_DIR_MODE });
  const named = oneLine(labelWithTicket(label ?? [command, ...args].join(" "), env));
  const wait = waitReport({ slotDir, slots, write, reportMs, now });
  return await waitForSlot({ tools, slotDir, slots, command, args, named, env, cwd, output, write, now, sleep, pollMs, maxHoldMs, graceMs, wait });
}

/** What the wait for a slot is made of: the tools and the slot directory it waits in, the command and its name, the seams a test gives, and the report of the wait. */
type SlotTries = Readonly<{ tools: { flock: string; nice: string; ionice: string }; slotDir: string; slots: number; command: string; args: string[]; named: string; env: Record<string, string | undefined>; cwd?: string; output: "inherit" | "ignore"; write: (text: string) => void; now: () => number; sleep: (ms: number) => Promise<void>; pollMs: number; maxHoldMs: number; graceMs: number; wait: WaitReport }>;

/**
 * Wait for a free slot, trying them in turn and saying that all are held between rounds: the status of the run that takes a slot.
 * @param tries what the wait is made of
 */
async function waitForSlot(tries: SlotTries): Promise<number> {
  for (;;) {
    const taken = await trySlotsInTurn(tries);
    if (taken !== null) return taken;
  }
}

/**
 * The slots tried in turn: the status of the run of the slot that was taken, or, when all are held, null after saying so and waiting one poll.
 * @param tries what the wait is made of
 */
async function trySlotsInTurn(tries: SlotTries): Promise<number | null> {
  for (let index = 0; index < tries.slots; index += 1) {
    const taken = await trySlotInTurn(tries, index);
    if (taken !== null) return taken;
  }
  tries.wait.say();
  await tries.sleep(tries.pollMs);
  return null;
}

/**
 * One try at a slot: start the command under `flock` in slot `index`, and the status of the run when the slot was taken, or null when it was held.
 * @param tries what the wait is made of
 * @param index the number of the slot the command starts in
 */
async function trySlotInTurn(tries: SlotTries, index: number): Promise<number | null> {
  const onStart = (pid: number) => startSlot(tries, index, pid);
  const outcome = await tryOnce({ index, tools: tries.tools, dir: tries.slotDir, command: tries.command, args: tries.args, label: tries.named, since: tries.now(), env: tries.env, cwd: tries.cwd, output: tries.output, onStart });
  return outcome.held ? outcome.status : null;
}

/**
 * Record that `pid` has taken slot `index`, and what is done when its command closes: whether the run was ended at the ceiling.
 * @param tries what the wait is made of
 * @param index the number of the slot the command starts in
 * @param pid the process the command started as
 */
function startSlot(tries: SlotTries, index: number, pid: number): () => boolean {
  const waited = tries.wait.waited();
  if (waited !== null) recordWait({ slotDir: tries.slotDir, index, waited, label: tries.named, cwd: tries.cwd, at: tries.now(), write: tries.write });
  recordRun({ slotDir: tries.slotDir, slot: index, slots: tries.slots, pid, label: tries.named, at: tries.now(), write: tries.write });
  return endAtCeiling({ pid, slot: index, slotDir: tries.slotDir, label: tries.named, since: Date.now(), maxHoldMs: tries.maxHoldMs, graceMs: tries.graceMs }, { output: tries.output, write: tries.write });
}

/** @param {{ command: string, args: string[], env: Record<string, string | undefined>, cwd?: string, output: "inherit" | "ignore" }} run @returns {Promise<number>} */
export function runAsIs({ command, args, env, cwd, output }: { command: string; args: string[]; env: Record<string, string | undefined>; cwd?: string; output: "inherit" | "ignore"; }): Promise<number> {
  return new Promise((settle, fail) => {
    const child = spawn(command, args, { cwd, env, stdio: output });
    const stopForwarding = forwardSignals(child);
    child.on("error", (cause) => { stopForwarding(); fail(cause); });
    child.on("close", (code, signal) => { stopForwarding(); settle(exitStatus(code, signal)); });
  });
}

/** Send this process's signals on to `child`, until the answer is called. */
function forwardSignals(child: ChildProcess): () => void {
  const forward = (signal: NodeJS.Signals) => child.kill(signal);
  for (const signal of SIGNALS) process.on(signal, forward);
  return () => { for (const signal of SIGNALS) process.off(signal, forward); };
}

/** A wait for a slot: `say` that all are held, and `waited`, the milliseconds since it began, or null while nothing has been said. */
export interface WaitReport { say: () => void; waited: () => number | null }

/** The report of a wait for the `slots` in `slotDir` on the clock `now`, written with `write` at the first `say` and then once every `reportMs`. */
export function waitReport({ slotDir, slots, write, reportMs, now }: { slotDir: string; slots: number; write: (text: string) => void; reportMs: number; now: () => number }): WaitReport {
  const began = now();
  let reportedAt: number | null = null;
  const say = () => {
    if (reportedAt !== null && now() - reportedAt < reportMs) return;
    write(waitingMessage({ slotDir, slots, waited: now() - began, now: now() }));
    reportedAt = now();
  };
  return { say, waited: () => (reportedAt === null ? null : now() - began) };
}

/** @param {{ slotDir: string, slots: number, waited: number, now: number }} wait @returns {string} what a queued run prints: which slots are held, by what, and how long it has waited */
function waitingMessage({ slotDir, slots, waited, now }: { slotDir: string; slots: number; waited: number; now: number; }): string {
  const held = Array.from({ length: slots }, (_, index) => `  ${describeSlot(slotDir, index, now)}`).join("\n");
  return `suite-slots: all ${slots} slots for a full test suite on this host are held; waiting for one (waited ${span(waited)}). It is not hung.\n${held}\n`;
}

/** @param {number} ms @returns {string} `4m12s` */
export function span(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / MS_PER_SECOND));
  return `${Math.floor(seconds / SECONDS_PER_MINUTE)}m${String(seconds % SECONDS_PER_MINUTE).padStart(2, "0")}s`;
}

/**
 * Who holds slot `index`, as the holder recorded it. The record is informational: the LOCK is the truth. A pid that cannot be seen from here is said to be so, and the label is
 * still shown: the holder may be in another pid namespace (a reviewer's sandbox hides the host's processes, and the host's from it), or the record is a dead holder's and the
 * one that has just taken the slot has not written its own.
 * @param {string} dir @param {number} index @param {number} now @returns {string}
 */
export function describeSlot(dir: string, index: number, now: number): string {
  let record = "";
  try {
    record = readFileSync(lockFileOf(dir, index), "utf8");
  } catch {
    // No record is a held slot whose holder has not written one yet (or one held by a plain `flock`): said as such.
  }
  const [pid, since, label] = record.trim().split("\t");
  if (!label) return `slot ${index}: held (no live record of by whom)`;
  return heldBy({ index, pid, label, age: span(now - Number(since)) });
}

/** What is said of slot `index`, whose record says the process `pid` took it `age` ago as `label`. */
function heldBy({ index, pid, label, age }: { index: number; pid: string; label: string; age: string }): string {
  if (alive(Number(pid))) return `slot ${index}: pid ${pid}, \`${label}\`, running ${age}`;
  return `slot ${index}: held, last recorded ${age} ago for \`${label}\` (pid ${pid} is not visible from here)`;
}

/** @param {number} pid @returns {boolean} whether a process with this id exists */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Append the line that says a run waited: ISO time, pid, cwd, milliseconds waited, slot, label. A record that cannot be written is said on `write` and the suite still runs: the limit
 * is the point, and the record is how it is read afterwards.
 * @param {{ slotDir: string, index: number, waited: number, label: string, cwd?: string, at: number, write: (text: string) => void }} wait
 */
export function recordWait({ slotDir, index, waited, label, cwd, at, write }: { slotDir: string; index: number; waited: number; label: string; cwd?: string; at: number; write: (text: string) => void; }) {
  const where = (cwd ?? process.cwd()).replace(/\s/g, " ");
  const line = `${[new Date(at).toISOString(), process.pid, where, waited, index, label].join("\t")}\n`;
  try {
    appendFileSync(join(slotDir, WAITS_LOG), line);
  } catch (cause) {
    write(`suite-slots: could not record this wait in ${join(slotDir, WAITS_LOG)}: ${(cause as Error).message}\n`);
  }
}

/**
 * The directory holding the slots: the SAME path for every caller on the host, whatever its `HOME`, `XDG_CACHE_HOME` or `TMPDIR`, because a path that varies with them is a limit per caller and
 * not per host (#3536). Per user (the uid in the name) so one user's directory, made 0700, cannot refuse another's; the agent host runs everything as one.
 * @param {Record<string, string | undefined>} env @returns {string}
 */
export function slotDirectory(env: Record<string, string | undefined> = process.env): string {
  if (env[SLOT_DIR_ENV]) return env[SLOT_DIR_ENV];
  return join(SHARED_TMP, `agent-org-suite-slots-${process.getuid?.() ?? "shared"}`);
}

/** @param {Record<string, string | undefined>} env @returns {{ flock: string, nice: string, ionice: string }} @throws {SuiteSlotRefusal} naming every tool that is missing */
export function requiredTools(env: Record<string, string | undefined>): { flock: string; nice: string; ionice: string; } {
  const found = { flock: findOnPath("flock", env.PATH), nice: findOnPath("nice", env.PATH), ionice: findOnPath("ionice", env.PATH) };
  const missing = Object.entries(found).filter(([, path]) => path === null).map(([name]) => `\`${name}\``);
  if (missing.length > 0) {
    throw new SuiteSlotRefusal(`suite-slots: ${missing.join(" and ")} not found on PATH, so this suite is NOT being run: the host-wide limit on concurrent suites cannot be taken without `
      + "it, and running without the limit is the one outcome this refuses. Install util-linux (flock, ionice) and coreutils (nice), or run on a runner (`CI` set).");
  }
  return (found as { flock: string, nice: string, ionice: string });
}

/** @param {string} name @param {string | undefined} pathVar @returns {string | null} the first executable called `name` on `pathVar`, or null */
export function findOnPath(name: string, pathVar: string | undefined): string | null {
  for (const dir of (pathVar ?? "").split(delimiter).filter(Boolean)) {
    const candidate = join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not in this directory: the next one is the answer, and none is reported by the refusal below.
    }
  }
  return null;
}

/**
 * One try at slot `index`: start the command under `flock` and, if the slot was free, run it to its end.
 * @param {{ index: number, tools: { flock: string, nice: string, ionice: string }, dir: string, command: string, args: string[], label: string, since: number,
 *   env: Record<string, string | undefined>, cwd?: string, output: "inherit" | "ignore", onStart: (pid: number) => () => boolean }} attempt `onStart` is called once, when the command has started in the slot,
 * and answers what is called when it has closed, which says whether the run was ended at the ceiling
 * @returns {Promise<{ held: false } | { held: true, status: number }>}
 */
function tryOnce({ index, tools, dir, command, args, label, since, env, cwd, output, onStart }: {
        index: number; tools: { flock: string; nice: string; ionice: string; }; dir: string; command: string; args: string[]; label: string; since: number;
        env: Record<string, string | undefined>; cwd?: string; output: "inherit" | "ignore"; onStart: (pid: number) => () => boolean;
    }): Promise<{ held: false; } | { held: true; status: number; }> {
  const lockFile = lockFileOf(dir, index);
  return new Promise((settle, fail) => {
    let close: (() => boolean) | undefined;
    const child = spawn("/bin/sh", ["-c", HOLDER_SCRIPT, "suite-slot",
      lockFile, String(since), label, tools.flock, tools.nice, String(NICE_LEVEL), tools.ionice, String(IONICE_CLASS), command, ...args],
    { cwd, env: { ...env, [SLOT_ENV]: String(index) }, stdio: [output, output, output, "pipe"] });
    child.stdio[3]?.on("data", () => {
      close ??= onStart(child.pid as number);
    });
    const stopForwarding = forwardSignals(child);
    child.on("error", (cause) => { stopForwarding(); fail(new SuiteSlotRefusal(`suite-slots: could not start /bin/sh: ${cause.message}`)); });
    child.on("close", (code, signal) => {
      stopForwarding();
      const status = exitStatus(code, signal);
      if (close !== undefined) return settle({ held: true, status: close() ? endedStatus(status) : status });
      if (code === CONFLICT_EXIT) return settle({ held: false });
      return fail(new SuiteSlotRefusal(`suite-slots: taking the slot ended with ${signal ?? code} before the command started (lock ${lockFile}), so nothing ran and no slot was taken`));
    });
  });
}

/**
 * End the command of `run`, and everything it started, when it has held its slot too long, saying so with `write`. The answer is called once the command has closed: it ends what is
 * left of the tree, and says whether the run was ended.
 *
 * A {@link WATCH_SCRIPT} of its own stands behind this timer, writing to `output`, because the command keeps the lock when this process is killed, and the timer goes with this process.
 * It is ended with the command: it holds this process's stderr, so a reader of that would otherwise wait for its next look.
 */
function endAtCeiling(run: Watched, { output, write }: { output: "inherit" | "ignore"; write: (text: string) => void }): () => boolean {
  const backstop = startBackstop(run, output);
  let killRest: (() => void) | null = null;
  const ceiling = setTimeout(() => { killRest = endTree(run, write); }, run.maxHoldMs);
  return () => {
    clearTimeout(ceiling);
    backstop.kill("SIGKILL");
    killRest?.();
    return killRest !== null;
  };
}

/** Watch the command of `run` from a process that outlives this one, writing to `output`. It acts a grace period after this process's own timer would have been done. */
function startBackstop(run: Watched, output: "inherit" | "ignore"): ChildProcess {
  const positional = watchArguments({ ...run, maxHoldMs: run.maxHoldMs + 2 * run.graceMs });
  const watcher = spawn("/bin/sh", ["-c", WATCH_SCRIPT, "suite-slot-watch", ...positional], { detached: true, stdio: ["ignore", "ignore", output] });
  watcher.unref();
  return watcher;
}

/** Record that `run` is being ended, say so on `write`, and send its tree `SIGTERM`, then `SIGKILL` after the grace period. The answer sends that `SIGKILL` now. */
function endTree(run: Watched, write: (text: string) => void): () => void {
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

/** Send `signal` to each of `pids` that is still there; one that cannot be signalled is said on `write`, and the rest are still sent it. */
function signalEach(pids: number[], signal: NodeJS.Signals, write: (text: string) => void): void {
  for (const pid of new Set(pids)) signalOne(pid, signal, write);
}

function signalOne(pid: number, signal: NodeJS.Signals, write: (text: string) => void): void {
  try {
    process.kill(pid, signal);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ESRCH") write(`suite-slots: could not send ${signal} to pid ${pid}: ${(cause as Error).message}\n`);
  }
}

/** What `run` is told when it is ended. */
export function overrunMessage(run: Pick<Watched, "slot" | "maxHoldMs" | "label">): string {
  return `suite-slots: this run has held slot ${run.slot} for ${span(run.maxHoldMs)}, the most a run may (HEY-147), and is being ended: ${run.label}`;
}

/** The positional arguments of {@link WATCH_SCRIPT} for `run`. */
export function watchArguments(run: Watched): string[] {
  const seconds = (ms: number): string => String(Math.ceil(ms / MS_PER_SECOND));
  const log = join(run.slotDir, OVERRUNS_LOG);
  return [String(run.pid), String(run.since), run.label, seconds(run.maxHoldMs), seconds(run.graceMs), log, String(run.slot), overrunMessage(run)];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(await main(process.argv.slice(2)));
