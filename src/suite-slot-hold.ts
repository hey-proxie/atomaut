/**
 * command: `node src/suite-slot-hold.ts low -- <command>` runs a typecheck behind the board, `node src/suite-slot-hold.ts report [--hours <n>]` reads who held the suite slots
 *
 * EVERY TEST RUN TAKES A SLOT FROM ITS OWN CONFIG (HEY-55). `runUnderSlot` (`src/suite-slots.ts`) holds a slot for a command it starts, so only the callers that used it were
 * limited, and a bare `rstest run` was not. Every suite loads one of the two rstest configs, whoever starts it, so they call `holdSuiteSlot`, which holds a slot for the process
 * that is already running.
 *
 * THE LOCK IS HELD BY A SHELL THAT WATCHES ITS CALLER, because Node has no `flock`. The kernel releases it when the shell exits, and the shell exits when the caller does, whatever
 * ends the caller.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { getPriority, setPriority } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { HOLDER_NAME, labelWithTicket, lockedSlots, lockFileOf, recordRun, RUNS_LOG, runsOutsideSlot, SLOT_ENV, WAITS_LOG } from "./suite-slot-record.ts";
import {
  CONFLICT_EXIT, insideSlot, IONICE_CLASS, NICE_LEVEL, oneLine, recordWait, REFUSED_EXIT, requiredTools, runAsIs, SLOT_COUNT, SLOT_DIR_MODE, slotDirectory, span, SuiteSlotRefusal,
  WAIT_POLL_MS, WAIT_REPORT_MS, waitingMessage,
} from "./suite-slots.ts";

const MAX_NICE = 19;
const MS_PER_HOUR = 3_600_000;
const DEFAULT_REPORT_HOURS = 24;
const NOT_LINUX = "suite-slots: not on Linux, so no host suite slot is taken (A11-513)\n";
const USAGE = "usage: node src/suite-slot-hold.ts low -- <command> [args...]   (at low priority, in no slot)\n"
  + "       node src/suite-slot-hold.ts report [--hours <n>]         (who held the slots)\n";

/**
 * As `sh`: take `flock` on fd 9, record the CALLER as the holder, say "held" on fd 3, then stay until the caller is gone. A caller that has died and has not been reaped (state
 * `Z`) is gone too, though `kill -0` still finds it. `sleep` is started without fd 9, or it would keep the lock after this shell is killed. Positional: lock file, since, label,
 * flock, caller's pid.
 */
const HOLD_SCRIPT = `lock="$1"; since="$2"; label="$3"; flock="$4"; caller="$5"
exec 9>>"$lock" || exit ${REFUSED_EXIT}
"$flock" --nonblock --conflict-exit-code ${CONFLICT_EXIT} 9 || exit $?
printf '%s\\t%s\\t%s\\n' "$caller" "$since" "$label" > "$lock"
echo held >&3
exec 3>&-
while read -r stat 2>/dev/null < "/proc/$caller/stat"; do
  case "\${stat##*) }" in Z*|X*) break ;; esac
  sleep 1 9>&-
done`;

/** What a config passes; everything but `label` is for a test. */
export interface HoldRequest {
  label: string; env?: Record<string, string | undefined>; dir?: string; slots?: number; argv?: readonly string[]; platform?: NodeJS.Platform;
  write?: (text: string) => void; pollMs?: number; reportMs?: number;
}

/** A {@link HoldRequest} with its defaults filled in, for a run that does take a slot. */
type Hold = Required<Pick<HoldRequest, "label" | "env" | "slots" | "write" | "pollMs" | "reportMs">> & { slotDir: string; tools: ReturnType<typeof requiredTools> };

/**
 * Hold one of the host's suite slots for THIS process until it ends, waiting for one if all are held, and lower its priority. The processes it starts afterwards inherit both.
 * It does nothing when `request` is on a runner (`CI` set), inside a slot already, or `rstest list`, which runs no test.
 *
 * @throws {SuiteSlotRefusal} when `flock`, `nice` or `ionice` is missing, or the slot cannot be taken
 */
export async function holdSuiteSlot(request: HoldRequest): Promise<void> {
  const { env = process.env, argv = process.argv, platform = process.platform, write = (text: string) => process.stderr.write(text) } = request;
  if (env.CI || insideSlot(env) || argv[2] === "list") return;
  if (platform !== "linux") return void write(NOT_LINUX);
  await holdSlot(holdOf(request, env, write));
}

/** `request` with its defaults, the caller's `env` and `write`, the tools found and the slot directory made. */
function holdOf(request: HoldRequest, env: Hold["env"], write: Hold["write"]): Hold {
  const { slots = SLOT_COUNT, pollMs = WAIT_POLL_MS, reportMs = WAIT_REPORT_MS } = request;
  const tools = requiredTools(env);
  const slotDir = request.dir ?? slotDirectory(env);
  makeSlotDirectory(slotDir);
  return { label: oneLine(labelWithTicket(request.label, env)), env, write, slots, pollMs, reportMs, tools, slotDir };
}

function makeSlotDirectory(dir: string): void {
  try {
    mkdirSync(dir, { recursive: true, mode: SLOT_DIR_MODE });
  } catch (cause) {
    throw new SuiteSlotRefusal(`suite-slots: the slot directory ${dir} cannot be made (${(cause as Error).message}), so this suite is NOT being run`);
  }
}

async function holdSlot(hold: Hold): Promise<void> {
  const { slotDir, slots, label, write } = hold;
  const { index, waited } = await takeSlot(hold);
  const { env } = hold;
  env[SLOT_ENV] = String(index);
  if (waited !== null) recordWait({ slotDir, index, waited, label, at: Date.now(), write });
  recordRun({ slotDir, slot: index, slots, pid: process.pid, label, at: Date.now(), write });
  lowerPriority(hold.tools.ionice);
}

/** The slot `hold` gets for this process, and how long it waited for it (null when a slot was free). It says what `runUnderSlot` says while it waits. */
async function takeSlot(hold: Hold): Promise<{ index: number; waited: number | null }> {
  const wait = sayWaiting(hold);
  let index = await takeFreeSlot(hold);
  while (index === null) index = await takeFreeSlotAfter(wait.say, hold);
  return { index, waited: wait.waited() };
}

/** One poll of a wait: `say` that all are held, pause, and try the slots of `hold` again. */
async function takeFreeSlotAfter(say: () => void, hold: Hold): Promise<number | null> {
  say();
  await new Promise((done) => setTimeout(done, hold.pollMs));
  return takeFreeSlot(hold);
}

/** The waiting message for the `slots` in `slotDir`, written with `write`: `say` writes it at the first call and then once every `reportMs`; `waited` is null until it has been written. */
function sayWaiting({ slotDir, slots, write, reportMs }: Hold): { say: () => void; waited: () => number | null } {
  const began = Date.now();
  let reportedAt: number | null = null;
  const say = () => {
    if (reportedAt !== null && Date.now() - reportedAt < reportMs) return;
    write(waitingMessage({ slotDir, slots, waited: Date.now() - began, now: Date.now() }));
    reportedAt = Date.now();
  };
  return { say, waited: () => (reportedAt === null ? null : Date.now() - began) };
}

/** Try each slot of `hold` once: the number of the one taken, or null when all are held. */
async function takeFreeSlot(hold: Hold): Promise<number | null> {
  for (let index = 0; index < hold.slots; index += 1) {
    if (await startHolder(hold, lockFileOf(hold.slotDir, index))) return index;
  }
  return null;
}

/** Start a holder of `hold` on `lockFile`: true when it holds the slot, false when another process does. */
function startHolder(hold: Hold, lockFile: string): Promise<boolean> {
  const holder = spawnHolder(hold, lockFile);
  return new Promise((settle, fail) => {
    holder.stdio[3]?.once("data", () => {
      keepUntilExit(holder);
      settle(true);
    });
    holder.on("error", (cause) => fail(new SuiteSlotRefusal(`suite-slots: could not start /bin/sh: ${cause.message}`)));
    holder.on("close", (code, signal) => (code === CONFLICT_EXIT ? settle(false) : fail(notTaken(signal ?? code, lockFile))));
  });
}

/** The refusal for a holder of `lockFile` that ended with `ending`, neither holding the slot nor finding it held. */
function notTaken(ending: NodeJS.Signals | number | null, lockFile: string): SuiteSlotRefusal {
  return new SuiteSlotRefusal(`suite-slots: taking the slot ended with ${ending} (lock ${lockFile}), so nothing ran and no slot was taken`);
}

/**
 * Spawn the holder, with the `label`, `tools` and `env` of the hold, on `lockFile`. It has a process group of its own: a Ctrl-C to the caller's group must not free the slot before
 * the caller has ended.
 */
function spawnHolder({ label, tools, env }: Hold, lockFile: string): ChildProcess {
  const positional = [lockFile, String(Date.now()), label, tools.flock, String(process.pid)];
  return spawn("/bin/sh", ["-c", HOLD_SCRIPT, HOLDER_NAME, ...positional], { env, detached: true, stdio: ["ignore", "ignore", "ignore", "pipe"] });
}

/** Let this process end while `holder` runs, and end `holder` with it, so that a normal exit frees the slot at once. */
function keepUntilExit(holder: ChildProcess): void {
  holder.unref();
  holder.stdio[3]?.destroy();
  process.once("exit", () => holder.kill("SIGKILL"));
}

/**
 * Lower the priority of every thread this process has, with `ionice` for the disk: Linux keeps niceness and the I/O class per thread, and a thread or process started later takes
 * its starter's.
 */
function lowerPriority(ionice: string): void {
  const threads = readdirSync("/proc/self/task").map(Number);
  for (const thread of threads) setPriority(thread, Math.min(MAX_NICE, getPriority(thread) + NICE_LEVEL));
  const result = spawnSync(ionice, ["-c", String(IONICE_CLASS), "-p", ...threads.map(String)], { encoding: "utf8" });
  if (result.status !== 0) throw new SuiteSlotRefusal(`suite-slots: \`ionice\` failed (${result.stderr.trim()}), so this suite is NOT being run at normal I/O priority`);
}

/** The CLI, answering the exit code of what `argv` asks for. */
export async function main(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (sub === "low" && rest[0] === "--" && rest[1] !== undefined) return runLowOrRefuse(rest[1], rest.slice(2));
  const hours = sub === "report" ? reportHours(rest) : null;
  if (hours === null) {
    process.stderr.write(USAGE);
    return 2;
  }
  process.stdout.write(slotReport({ dir: slotDirectory(), hours }));
  return 0;
}

async function runLowOrRefuse(command: string, args: string[]): Promise<number> {
  try {
    return await runLow({ command, args });
  } catch (error) {
    return refused(error);
  }
}

/** The exit code 1 for a run that was refused, after printing why; an `error` that is not a refusal is thrown again. */
function refused(error: unknown): number {
  if (!(error instanceof SuiteSlotRefusal)) throw error;
  process.stderr.write(`${error.message}\n`);
  return 1;
}

/** What {@link runLow} runs; `env`, `platform` and `output` are for a test. */
export interface LowRun { command: string; args: string[]; env?: Record<string, string | undefined>; platform?: NodeJS.Platform; output?: "inherit" | "ignore" }

/**
 * Run `command` with its `args` at the suites' priority, in no slot, and resolve with its status. On a runner (`CI` in `env`), off Linux (`platform`), or inside a slot, which
 * already has that priority, it runs as it is, with its `output` as asked.
 */
export function runLow({ command, args, env = process.env, platform = process.platform, output = "inherit" }: LowRun): Promise<number> {
  if (env.CI || insideSlot(env) || platform !== "linux") return runAsIs({ command, args, env, output });
  const { nice, ionice } = requiredTools(env);
  return runAsIs({ command: nice, args: ["-n", String(NICE_LEVEL), ionice, "-c", String(IONICE_CLASS), command, ...args], env, output });
}

/** Whether every slot of this host is held now, so that a test run started by a process with `env` would wait. */
export function allSlotsHeld(env: Record<string, string | undefined> = process.env): boolean {
  if (env.CI || insideSlot(env)) return false;
  return lockedSlots(slotDirectory(env), Array.from({ length: SLOT_COUNT }, (_, index) => index)) === SLOT_COUNT;
}

/** The hours `report` was asked for by `args`, or null for arguments it does not know. */
function reportHours(args: string[]): number | null {
  if (args.length === 0) return DEFAULT_REPORT_HOURS;
  const [flag, value, ...more] = args;
  const known = flag === "--hours" && more.length === 0;
  return known && Number(value) > 0 ? Number(value) : null;
}

/** What the last `hours` before `now` show of the slots in `dir`, from what each run recorded when it took one, and the test runs and typechecks that hold none now. */
export function slotReport({ dir, hours, now = Date.now() }: { dir: string; hours: number; now?: number }): string {
  const since = now - hours * MS_PER_HOUR;
  const outsideNow = runsOutsideSlot().map((run) => `outside a slot: pid ${run.pid}, nice ${run.nice}, \`${oneLine(run.command)}\``);
  return [`suite slots in ${dir}, the last ${hours} h`, ...runLines(recordsSince(dir, RUNS_LOG, since)), waitLine(recordsSince(dir, WAITS_LOG, since)), ...outsideNow, ""].join("\n");
}

/** The lines about the `records` of `runs.log`. */
function runLines(records: string[][]): string[] {
  const counts = records.map(([, , , held, outside]) => ({ held: Number(held), all: Number(held) + Number(outside) }));
  return [
    `slotted runs: ${counts.length}`,
    `most slots held at one moment: ${Math.max(0, ...counts.map(({ held }) => held))}`,
    `most suites at one moment, with those outside a slot: ${Math.max(0, ...counts.map(({ all }) => all))} (read at each slotted run's start)`,
  ];
}

/** The line about the `records` of `waits.log`. */
function waitLine(records: string[][]): string {
  const waits = records.map(([, , , waited]) => Number(waited));
  const longest = waits.length === 0 ? "" : `, the longest ${span(Math.max(...waits))}`;
  return `runs that waited: ${waits.length}${longest}`;
}

/** The tab-separated lines of the log `name` in `dir` whose time, the first field, is at or after `since`. */
function recordsSince(dir: string, name: string, since: number): string[][] {
  const lines = logText(join(dir, name)).split("\n").filter(Boolean);
  return lines.map((line) => line.split("\t")).filter(([at]) => Date.parse(at) >= since);
}

/** The log at `path`, empty when nothing has been written to it. */
function logText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return "";
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(await main(process.argv.slice(2)));
