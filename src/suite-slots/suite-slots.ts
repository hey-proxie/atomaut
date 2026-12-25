// @ts-check
/**
 * A HOST-WIDE LIMIT ON CONCURRENT FULL TEST SUITES (a11ign/a11ign#3536, chairman via `ceo`, 2026-10-04).
 *
 * **NOTHING LIMITED HOW MANY FULL SUITES RAN AT ONCE, SO EVERY ENGINEER'S RUN SLOWED EVERY OTHER ONE.** `sar -q` over 36 samples had the 1-minute load at a median of 26.60 on 16
 * cores and over 16 in 26 of them; at 21:35Z it read 98 with 94 `tsx` test processes alive, and one gate tick took 6 min 44 s. A suite is a whole `node --test` run (Node starts one
 * process per test file, up to the available parallelism less one) and `pnpm run verify` runs two long steps side by side, so the number of suites at a moment was the number of
 * engineers that happened to be verifying. This is the one place that says how many may.
 *
 * **A SLOT IS A LOCK FILE THE KERNEL HOLDS, BECAUSE THE KERNEL ALREADY HAS A COUNTING LOCK.** `flock(1)` takes an advisory lock on `slot-<n>.lock` and it is kept for as long as the command that
 * inherited it lives. A holder that is killed, however it is killed, releases it with no clean-up: that is why this is a lock and not a counter file, which a SIGKILL would leave
 * at "held" forever. Nothing here writes a number that has to be put back.
 *
 * **THE LOCK TRAVELS WITH THE COMMAND AND NOT WITH THIS PROCESS.** The command is `exec`ed by a shell that took the lock on its own fd (`HOLDER_SCRIPT`), so the process holding the lock IS
 * the suite, a signal this module forwards reaches the suite, and killing this wrapper's parent does not free a slot a suite is still using.
 *
 * **A WAITING SUITE WAITS, AND SAYS SO (#51: a queued run that prints nothing reads as a hang).** The third contender polls every `WAIT_POLL_MS`, prints once at the start which slots are
 * held, by what and for how long, and then every `WAIT_REPORT_MS`. It is not FIFO: whoever polls first after a release takes the slot, which is fair enough at two slots and a
 * minute-scale suite, and a queue would need a second piece of state a killed waiter could leave behind.
 *
 * **A WAIT IS RECORDED, BECAUSE THE MESSAGE ABOVE DIES WITH THE WAITER (a11ign/a11ign#3664, found reading #3608).** It goes to the waiting suite's own stderr, so afterwards nobody could read whether a
 * third contender ever queued, which is the only way to tell whether the slot count was the limit. A run that had to wait appends ONE line to `waits.log` in the slot directory when it gets
 * its slot: when, the waiter's pid and cwd, how long it waited, the slot, the label. A file and not the journal: `systemd-cat` exists, but the record has to be isolated per slot
 * directory (a test, `SLOT_DIR_ENV`), readable by whoever reads the locks beside it, and not rotated away. A run that never waited writes nothing, and a waiter that is killed while waiting writes
 * nothing either (the line is written on acquire), which is a gap and not a claim that nobody waited.
 *
 * **EVERY SUITE RUNS AT `nice -n 15 ionice -c 3` (chairman, 2026-10-04T21:40Z)**, so the gate, the listener and the seats always win the CPU and the disk. Both values are named below and
 * nothing else in either repository spells them.
 *
 * **A MISSING TOOL IS A REFUSAL, NEVER A SILENT RUN WITHOUT THE LIMIT.** If `flock`, `nice` or `ionice` is not on PATH, nothing runs and the message names it: a limit that quietly does not apply
 * is worse than no limit, because everyone believes it does.
 *
 * **A RUNNER IS NOT THIS HOST.** With `CI` set the command runs as it is: no slot and no renice.
 *
 * THE TWO ENTRY POINTS: `pnpm run verify` (the project's `scripts/verify.mjs` calls {@link runUnderSlot} on ITSELF, so the whole run takes one slot however many steps it runs beside each
 * other), and the full atomaut suite, `node src/suite-slots/suite-slots.ts suite`, which did not exist as one command. `node src/suite-slots/suite-slots.ts run -- <command>` is the same for any other full run. An rstest run of this repository takes its slot from its own config instead (`src/suite-slots/suite-slot-hold.ts`, HEY-55).
 */

import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, appendFileSync, constants, existsSync, mkdirSync, realpathSync } from "node:fs";
import { constants as osConstants } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { EndOnSignal } from "./suite-slot-end.ts";
import { Interrupts, SIGNALS } from "./suite-slot-interrupts.ts";
import { type WaitReport, waitReport } from "./suite-slot-wait-report.ts";
import { labelWithTicket, lockFileOf, recordRun, SLOT_ENV, WAITS_LOG } from "./suite-slot-record.ts";
import { endAtCeiling, type Start } from "./hold-ceiling.ts";
export { overrunMessage, watchArguments, WATCH_SCRIPT, type Start, type Watched } from "./hold-ceiling.ts";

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
export { describeSlot, span, waitReport, type WaitReport } from "./suite-slot-wait-report.ts";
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
const SIGNAL_EXIT_BASE = 128;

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

/** Refused before anything runs, and the message names what is missing: this is the error a caller prints and exits on. */
export class SuiteSlotRefusal extends Error {}

/** @param env @returns {boolean} true on a GitHub runner (or anything else that sets `CI`): not this host, so no slot */
const onRunner = (env: Record<string, string | undefined>): boolean => Boolean(env.CI);

/** The shell's convention for a command that closed: its `code`, or 128 plus the number of the `signal` that ended it. */
const exitStatus = (code: number | null, signal: NodeJS.Signals | null): number => (signal ? SIGNAL_EXIT_BASE + (osConstants.signals[signal] ?? 0) : (code ?? 1));

/** The status of a command that was ended at the ceiling: its own `status`, but never 0, since one that exits 0 on the `SIGTERM` did not pass. */
const endedStatus = (status: number): number => status || SIGNAL_EXIT_BASE + osConstants.signals.SIGTERM;

/** The status of a run that was told to end by `signal`: the shell's 128 + the signal's number. */
const signalStatus = (signal: NodeJS.Signals): number => SIGNAL_EXIT_BASE + (osConstants.signals[signal] ?? 0);

/** @param text @returns {string} one line, cut short: what a slot's record and a waiter's message say a command is */
export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim().slice(0, LABEL_LIMIT);

/** @param env @returns {boolean} whether this process is already running in a slot, so a script that re-runs itself under one does not do it twice */
export const insideSlot = (env: Record<string, string | undefined> = process.env): boolean => env[SLOT_ENV] !== undefined;

/** The root of this repository's checkout: where the full suite's globs are relative to. */
const TOOL_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** The full atomaut suite, as CI's `gate` runs it: every test file, one `node --test`. */
export const SUITE_COMMAND = Object.freeze({ command: process.execPath, args: ["--test", "src/**/*.test.ts"], cwd: TOOL_ROOT });

const USAGE = "usage: node src/suite-slots/suite-slots.ts suite                     (the full atomaut suite, in a slot)\n"
  + "       node src/suite-slots/suite-slots.ts run [--label=<text>] -- <command> [args...]   (any full run, in a slot)\n";

/** @param argv @returns {Promise<number>} the exit code */
export async function main(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  const status = await statusOf(sub, rest);
  if (status !== null) return status;
  process.stderr.write(USAGE);
  return 2;
}

async function statusOf(sub: string | undefined, rest: string[]): Promise<number | null> {
  try {
    return await commandStatus(sub, rest);
  } catch (error) {
    if (!(error instanceof SuiteSlotRefusal)) throw error;
    return refusedStatus(error);
  }
}

async function commandStatus(sub: string | undefined, rest: string[]): Promise<number | null> {
  if (sub === "suite" && rest.length === 0) return await runUnderSlot({ ...SUITE_COMMAND, label: "atomaut suite" });
  const split = rest.indexOf("--");
  const flags = sub === "run" && split !== -1 && rest[split + 1] !== undefined ? rest.slice(0, split) : null;
  if (flags === null || flags.some((flag) => !flag.startsWith("--label="))) return null;
  const label = flags.find((flag) => flag.startsWith("--label="))?.slice("--label=".length);
  return await runUnderSlot({ command: rest[split + 1], args: rest.slice(split + 2), label });
}

function refusedStatus(refusal: SuiteSlotRefusal): number {
  process.stderr.write(`${refusal.message}\n`);
  return 1;
}

/**
 * Run `command` in one of the host's slots, at `nice -n 15 ionice -c 3`, and resolve with its exit status (128 + n for a signal). The caller's environment reaches the command with
 * `SLOT_ENV` added. On a runner (`CI` set) it just runs the command. When every slot is held it WAITS, and says so at the start and then every `reportMs`. A command still running
 * at `maxHoldMs` is ended with everything it started (HEY-147), and its status is never 0.
 *
 * `now` and `sleep` are for a test, which must not wait a minute to see the minute's message. The `dir` is the slot directory, `slots` how many run at once, and `write` and `output` say where the
 * run's words and the command's output go. `pollMs`, `reportMs`, `maxHoldMs` and `graceMs` are the test's waits and ceilings, as `args`, `env`, `cwd` and `label` are the command's own.
 * `start` starts the holder of a slot and the watcher behind it, and is a test's way to decide the wait and the records with no shell.
 *
 * @returns
 * @throws {SuiteSlotRefusal} when `flock`, `nice` or `ionice` is missing, before anything runs
 */
export async function runUnderSlot({ command, args = [], env = process.env, cwd, label, slots = SLOT_COUNT, dir, write = (text) => process.stderr.write(text),
  output = "inherit", now = Date.now, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), pollMs = WAIT_POLL_MS, reportMs = WAIT_REPORT_MS,
  maxHoldMs = MAX_HOLD_MS, graceMs = END_GRACE_MS, start = spawn }: {
        command: string; args?: string[]; env?: Record<string, string | undefined>; cwd?: string; label?: string; slots?: number; dir?: string;
        write?: (text: string) => void; output?: "inherit" | "ignore"; now?: () => number; sleep?: (ms: number) => Promise<void>;
        pollMs?: number; reportMs?: number; maxHoldMs?: number; graceMs?: number; start?: Start;
    }): Promise<number> {
  if (onRunner(env)) return await runAsIs({ command, args, env, cwd, output });
  const tools = requiredTools(env);
  const { slotDir, named, wait } = prepareWait({ command, args, env, dir, label, slots, write, reportMs, now });
  return await listeningForSignals(wait, (interrupts) => waitForSlot({ tools, slotDir, slots, command, args, named, env, cwd, output, write, now, sleep, pollMs, maxHoldMs, graceMs, wait, interrupts, start }));
}

type WaitSetup = { command: string; args: string[]; env: Record<string, string | undefined>; dir?: string; label?: string; slots: number; write: (text: string) => void; reportMs: number; now: () => number };

function prepareWait({ command, args, env, dir, label, slots, write, reportMs, now }: WaitSetup): { slotDir: string; named: string; wait: WaitReport } {
  const slotDir = dir ?? slotDirectory(env);
  mkdirSync(slotDir, { recursive: true, mode: SLOT_DIR_MODE });
  const named = oneLine(labelWithTicket(label ?? [command, ...args].join(" "), env));
  const wait = waitReport({ slotDir, slots, write, reportMs, now, label: named });
  return { slotDir, named, wait };
}

/**
 * The answer of `work`, run while this process listens for the signals that end a slot run, which it stops listening for, and whose wait `wait` it ends, when `work` is over however it ends.
 * @param wait the run's wait for a slot
 * @param work what runs, given the signals' listener
 */
async function listeningForSignals(wait: WaitReport, work: (interrupts: Interrupts) => Promise<number>): Promise<number> {
  const interrupts = new Interrupts();
  try {
    return await work(interrupts);
  } finally {
    interrupts.stop();
    wait.taken();
  }
}

/** What the wait for a slot is made of: the tools and the slot directory it waits in, the command and its name, the seams a test gives, and the report of the wait. */
type SlotTries = Readonly<{ tools: { flock: string; nice: string; ionice: string }; slotDir: string; slots: number; command: string; args: string[]; named: string; env: Record<string, string | undefined>; cwd?: string; output: "inherit" | "ignore"; write: (text: string) => void; now: () => number; sleep: (ms: number) => Promise<void>; pollMs: number; maxHoldMs: number; graceMs: number; wait: WaitReport; interrupts: Interrupts; start: Start }>;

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
 * The slots tried in turn: the status of the run of the slot that was taken, or of the signal that ended the wait, or, when all are held, null after saying so and waiting one poll.
 * @param tries what the wait is made of
 */
async function trySlotsInTurn(tries: SlotTries): Promise<number | null> {
  const interrupted = tries.interrupts.received();
  if (interrupted !== null) return signalStatus(interrupted);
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
  const outcome = await tryOnce({ index, tools: tries.tools, dir: tries.slotDir, command: tries.command, args: tries.args, label: tries.named, since: tries.now(), env: tries.env, cwd: tries.cwd, output: tries.output, onStart,
    interrupts: tries.interrupts, write: tries.write, start: tries.start });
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
  tries.wait.taken();
  if (waited !== null) recordWait({ slotDir: tries.slotDir, index, waited, label: tries.named, cwd: tries.cwd, at: tries.now(), write: tries.write });
  recordRun({ slotDir: tries.slotDir, slot: index, slots: tries.slots, pid, label: tries.named, at: tries.now(), write: tries.write });
  return endAtCeiling({ pid, slot: index, slotDir: tries.slotDir, label: tries.named, since: Date.now(), maxHoldMs: tries.maxHoldMs, graceMs: tries.graceMs }, { output: tries.output, write: tries.write, start: tries.start });
}

/**
 * @param run @returns {Promise<number>}
 * @param run.command the string
 * @param run.args the list of string
 * @param run.env the Record
 * @param run.cwd the string
 * @param run.output the literal or literal
 */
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

/**
 * Append to `slotDir`'s waits log the line that says a run waited `waited` milliseconds for slot `index`: ISO time `at`, pid, the `cwd`, and the `label` of the run. A record that cannot be written is said on `write` and the suite still runs: the limit
 * is the point, and the record is how it is read afterwards.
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
 * @param env @returns {string}
 */
export function slotDirectory(env: Record<string, string | undefined> = process.env): string {
  if (env[SLOT_DIR_ENV]) return env[SLOT_DIR_ENV];
  return join(SHARED_TMP, `agent-org-suite-slots-${process.getuid?.() ?? "shared"}`);
}

/** @param env @returns {{ flock: string, nice: string, ionice: string }} @throws {SuiteSlotRefusal} naming every tool that is missing */
export function requiredTools(env: Record<string, string | undefined>): { flock: string; nice: string; ionice: string; } {
  const found = { flock: findOnPath("flock", env.PATH), nice: findOnPath("nice", env.PATH), ionice: findOnPath("ionice", env.PATH) };
  const missing = Object.entries(found).filter(([, path]) => path === null).map(([name]) => `\`${name}\``);
  if (missing.length > 0) {
    throw new SuiteSlotRefusal(`suite-slots: ${missing.join(" and ")} not found on PATH, so this suite is NOT being run: the host-wide limit on concurrent suites cannot be taken without `
      + "it, and running without the limit is the one outcome this refuses. Install util-linux (flock, ionice) and coreutils (nice), or run on a runner (`CI` set).");
  }
  return (found as { flock: string, nice: string, ionice: string });
}

/** @param name @param {string | undefined} pathVar @returns {string | null} the first executable called `name` on `pathVar`, or null */
export function findOnPath(name: string, pathVar: string | undefined): string | null {
  for (const dir of (pathVar ?? "").split(delimiter).filter(Boolean)) {
    const candidate = join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * One try at slot `index`: start the command under `flock` and, if the slot was free, run it to its end.
 * @param attempt
 * `onStart` is called once, when the command has started in the slot, and answers what is called when it has closed, which says whether the run was ended at the ceiling. A signal this process
 * gets while the command runs ends the command and everything it started (HEY-244), and the status is never 0.
 * @param attempt.index One try at slot `index`: start the command under `flock` and, if the slot was free, run it to its end.
 * @param attempt.tools the object with `flock`, `nice`, `ionice`
 * @param attempt.tools.flock One try at slot `index`: start the command under `flock` and, if the slot was free, run it to its end.
 * @param attempt.tools.nice the string
 * @param attempt.tools.ionice the string
 * @param attempt.dir the string
 * @param attempt.command the string
 * @param attempt.args the list of string
 * @param attempt.label the string
 * @param attempt.since the number
 * @param attempt.env the Record
 * @param attempt.cwd the string
 * @param attempt.output the literal or literal
 * @param attempt.onStart `onStart` is called once, when the command has started in the slot, and answers what is called when it has closed, which says whether the run was ended at the ceiling.
 * @param attempt.interrupts the Interrupts
 * @param attempt.write the function
 * @param attempt.start what starts the holder's shell
 * @returns
 */
function tryOnce({ index, tools, dir, command, args, label, since, env, cwd, output, onStart, interrupts, write, start }: {
        index: number; tools: { flock: string; nice: string; ionice: string; }; dir: string; command: string; args: string[]; label: string; since: number;
        env: Record<string, string | undefined>; cwd?: string; output: "inherit" | "ignore"; onStart: (pid: number) => () => boolean; interrupts: Interrupts; write: (text: string) => void; start: Start;
    }): Promise<{ held: false; } | { held: true; status: number; }> {
  const lockFile = lockFileOf(dir, index);
  return new Promise((settle, fail) => holdSlot({
    lockFile, since, label, tools, command, args, env, index, cwd, output, onStart, interrupts, write, start, settle, fail,
  }));
}

type SlotAttempt = Readonly<{ lockFile: string; since: number; label: string; tools: { flock: string; nice: string; ionice: string }; command: string; args: string[]; env: Record<string, string | undefined>; index: number; cwd?: string; output: "inherit" | "ignore"; onStart: (pid: number) => () => boolean; interrupts: Interrupts; write: (text: string) => void; start: Start; settle: (outcome: { held: false; } | { held: true; status: number; }) => void; fail: (cause: unknown) => void }>;

type StartedHolder = { close?: () => boolean };

function holdSlot(attempt: SlotAttempt): void {
  const { child, started } = spawnHolder(attempt);
  const ending = new EndOnSignal(child, attempt.write);
  const stopListening = attempt.interrupts.during((signal) => ending.end(signal));
  child.on("error", (cause) => {
    stopListening();
    attempt.fail(new SuiteSlotRefusal(`suite-slots: could not start /bin/sh: ${cause.message}`));
  });
  child.on("close", (code, signal) => closeHolder({ attempt, started, ending, stopListening, code, signal }));
}

function spawnHolder({ lockFile, since, label, tools, command, args, env, index, cwd, output, onStart, start }: SlotAttempt): { child: ChildProcess; started: StartedHolder } {
  const started: StartedHolder = {};
  const child = start("/bin/sh", ["-c", HOLDER_SCRIPT, "suite-slot",
    lockFile, String(since), label, tools.flock, tools.nice, String(NICE_LEVEL), tools.ionice, String(IONICE_CLASS), command, ...args],
  { cwd, env: { ...env, [SLOT_ENV]: String(index) }, stdio: [output, output, output, "pipe"] });
  child.stdio[3]?.on("data", () => {
    started.close ??= onStart(child.pid as number);
  });
  return { child, started };
}

function closeHolder({ attempt, started, ending, stopListening, code, signal }: { attempt: SlotAttempt; started: StartedHolder; ending: EndOnSignal; stopListening: () => void; code: number | null; signal: NodeJS.Signals | null }): void {
  stopListening();
  const status = exitStatus(code, signal);
  const signalled = ending.finish();
  const overran = started.close?.() ?? false;
  if (started.close !== undefined) return attempt.settle({ held: true, status: closedStatus({ status, signalled, overran }) });
  if (signalled !== null || code === CONFLICT_EXIT) return attempt.settle({ held: false });
  return attempt.fail(new SuiteSlotRefusal(`suite-slots: taking the slot ended with ${signal ?? code} before the command started (lock ${attempt.lockFile}), so nothing ran and no slot was taken`));
}

/** How a command in a slot closed: its own `status`, the signal that ended its run when one did, and whether it was ended at the ceiling. */
type Closing = Readonly<{ status: number; signalled: NodeJS.Signals | null; overran: boolean }>;

/** The status of the run of a command that `closing` says closed (its `status`, `signalled` and `overran`): never 0 for one that a signal or the ceiling ended. */
function closedStatus(closing: Closing): number {
  if (closing.signalled !== null) return closing.status || signalStatus(closing.signalled);
  return closing.overran ? endedStatus(closing.status) : closing.status;
}

/**
 * Whether node was started on the module at `moduleUrl`, by its own path or through a symlinked folder such as `tool/current` (HEY-298). An `argv[1]` that is no file (`node -e`) starts none.
 * @param moduleUrl the module's `import.meta.url`
 * @returns whether to run its command line
 */
export function startedAs(moduleUrl: string): boolean {
  const started = process.argv[1];
  return started !== undefined && existsSync(started) && moduleUrl === pathToFileURL(realpathSync(started)).href;
}

if (startedAs(import.meta.url)) process.exit(await main(process.argv.slice(2)));
