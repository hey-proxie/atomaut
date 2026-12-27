// @ts-check
/**
 * `atomaut process start|list|log|restart|stop`: a server a run needs for longer than its session is owned by its TICKET. Each runs in a transient systemd user service of its own, `atomaut-ticket-<KEY>-<name>.service`, outside the run's scope,
 * herdr's unit and the instance's, so restarting any of them does not reach it. A supervisor in the unit (`supervisor.ts`) holds the retries and the time limit; the board stops what a finished ticket left (`pass.ts`).
 *
 * IT TALKS TO SYSTEMD AND TO FILES, NOT TO THE BOARD, so it works while the board restarts.
 */
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import { NO_SESSION_BUS, SESSION_BUS_ENV } from "../../lib/processes/session-bus.ts";
import { ticketStateDirectoryOf } from "../jobserver/ticket-state-directory.ts";
import { KILLED } from "./end-others.ts";
import { liveMachine } from "./machine.ts";
import type { Lock, ProcessMachine } from "./machine.types.ts";
import { lastLines, moveLogAside } from "./output-log.ts";
import { ownedBy } from "./owner.ts";
import type { Owned } from "./owner.types.ts";
import type { Call, ProcessDependencies, Startable, Stopping, Task, UnitArgumentsOptions, Verb } from "./command.types.ts";
import { allRecords, isLiveStatus, processDirectory, processUnit, readState, recordsOf, UnreadableRecord, writeSpec, writeState } from "./record.ts";
import type { ProcessRecord, ProcessSpec, ProcessState } from "./record.types.ts";
import { linesOf, ownArguments, PASSED_ENV, startRequestOf, valueOf } from "./request.ts";
import type { StartRequest } from "./request.types.ts";
import { boardsEnd, hoursAndMinutes, recordLine } from "./words.ts";

const USAGE = [
  "usage: atomaut process start --name=<name> --limit=<30m|6h> [--dir=<folder>] [--port=<n>]... [--health=<url>] [--env=<NAME>]... -- <command>",
  "       atomaut process list [--json]",
  "       atomaut process log <name> [--lines=<n>]",
  "       atomaut process restart <name>",
  "       atomaut process stop <name>",
].join("\n");
const FLAGS = ["--name=", "--limit=", "--dir=", "--port=", "--health=", "--env=", "--json", "--lines=", "--ticket="];

const REFUSED_EXIT = 1;
const USAGE_EXIT = 2;

/** The most processes of one ticket that live at once. */
const MAX_LIVE = 8;
const READY_MS = 60_000;
const READY_LOOK_MS = 500;
/** How long a command with nothing to ask it must have run to be called started. */
const SETTLED_MS = 1_000;
const FAILED_LOG_LINES = 20;
/** How long a call waits for another that starts or stops a process of the same ticket: longer than a unit takes to end. */
const LOCK_MS = 25_000;
const LOCK_LOOK_MS = 200;
/** How long after its limit systemd itself ends a unit whose supervisor hangs. */
const BACKSTOP_MS = 60_000;
const MS_PER_SECOND = 1_000;

const SUPERVISOR = fileURLToPath(new URL("./supervise-main.ts", import.meta.url));

/** Nothing was done, for the reason it gives; `main` says it and exits with `code`. */
class Refusal extends Error {
  readonly code: number;
  constructor(message: string, code: number = REFUSED_EXIT) {
    super(message);
    this.code = code;
  }
}

/** `argv` as the shell gave it: a flag that is not `process`'s own is refused, and the command after `--` keeps its flags. */
export async function runFromShell(argv: readonly string[]): Promise<void> {
  refuseUnknownFlags(FLAGS, { entry: new URL("../../commands/ticket-mode/ticket-process/command-cli.ts", import.meta.url).href, command: "atomaut process", argv: [...ownArguments(argv)] });
  process.exitCode = await main(argv);
}

/**
 * The command on `argv` over `deps`; answers its exit code.
 * @param argv the arguments after the program's name
 * @param dependencies the machine and the streams the command uses
 */
export async function main(argv: readonly string[], dependencies: ProcessDependencies = liveDependencies()): Promise<number> {
  const [verb = "", ...rest] = argv;
  const done = await attemptAsync(() => actOn(verb, rest, dependencies));
  if (done.ok) return done.value;
  const { error } = done;
  if (!(error instanceof Refusal || error instanceof UnreadableRecord)) throw error;
  dependencies.err(`process: ${error.message}`);
  return error instanceof Refusal ? error.code : REFUSED_EXIT;
}

/** The machine this is typed on. */
function liveDependencies(): ProcessDependencies {
  const { env } = process;
  return { env, cwd: process.cwd(), stateDir: ticketStateDirectoryOf(env), machine: liveMachine(), out: (line) => void process.stdout.write(`${line}\n`), err: (line) => void process.stderr.write(`${line}\n`) };
}

/**
 * Do what `verb` says with `argv` over `deps`, for the ticket the caller acts for. THROWS {@link Refusal}.
 * @param verb the verb the command was given
 * @param argv the arguments after the verb
 * @param dependencies the machine and the streams the command uses
 */
async function actOn(verb: string, argv: readonly string[], dependencies: ProcessDependencies): Promise<number> {
  const act = Object.hasOwn(VERBS, verb) ? VERBS[verb] : undefined;
  if (act === undefined) throw new Refusal(`${verb === "" ? "a verb is needed" : `${verb} is not a verb of process`}\n${USAGE}`, USAGE_EXIT);
  const named = valueOf(ownArguments(argv), "ticket");
  if (named !== null && !OWNERS_VERBS.has(verb)) throw new Refusal(`--ticket is for ${[...OWNERS_VERBS].join(", ")} only: a process is started and restarted by its ticket's run`);
  const owned = ownedBy({ ticket: dependencies.env.ATOMAUT_TICKET || null, unit: dependencies.machine.callerUnit(), named }, dependencies.stateDir);
  if (typeof owned === "string") throw new Refusal(owned);
  return act({ deps: dependencies, argv, owned });
}

/** `process start`, over `deps`: check what `argv` asks, start it for the ticket `owned`, and wait until it is ready. */
async function start({ deps, argv, owned }: Call): Promise<number> {
  const request = startRequestOf(argv);
  if (typeof request === "string") throw new Refusal(`${request}\n${USAGE}`, USAGE_EXIT);
  const spec = specOf(request, deps);
  const startable = { dir: processDirectory(owned.ticketDir, spec.name), spec };
  await alone(deps, owned, () => startNew(deps, owned, startable));
  return untilReady(deps, owned.key, startable);
}

/**
 * Start the process of `startable`, over `dependencies`, for the ticket `owned`, unless it may not be, with a record and a log of its own.
 * @param dependencies the machine and the streams the command uses
 * @param owned the ticket the process is for
 * @param startable the process to start, its folder and its spec
 */
async function startNew(dependencies: ProcessDependencies, owned: Owned, startable: Startable): Promise<void> {
  const { dir: directory, spec } = startable;
  await refuseUnstartable(dependencies, owned, spec);
  moveLogAside(directory);
  writeSpec(directory, spec);
  await launch(dependencies, owned.key, { dir: directory, spec });
}

/**
 * Do `act` while no other call over `deps` starts or stops a process of the ticket `owned`: each checks what lives before it writes.
 * @param dependencies the machine and the streams the command uses
 */
async function alone<T>(dependencies: ProcessDependencies, owned: Owned, act: Task<T>): Promise<T> {
  const lock = await lockOf(dependencies, join(owned.ticketDir, "processes.lock"));
  try {
    return await act();
  } finally {
    lock.release();
  }
}

/** The lock at `path` of `machine`, once its holder lets it go. THROWS {@link Refusal} when it does not in {@link LOCK_MS}. */
async function lockOf({ machine }: ProcessDependencies, path: string): Promise<Lock> {
  const until = machine.now() + LOCK_MS;
  let lock = machine.lock(path);
  while ("holder" in lock && machine.now() < until) {
    await machine.wait(LOCK_LOOK_MS);
    lock = machine.lock(path);
  }
  if ("holder" in lock) throw new Refusal(`another \`atomaut process\` of this ticket is starting or stopping one (pid ${lock.holder}): try again when it is done`);
  return lock;
}

/** What is `asked`, as it is recorded, with its `dir` read from `cwd` and its limit of `limitMs` from now, by the clock of `machine`. */
function specOf({ limitMs, dir, ...asked }: StartRequest, { cwd, machine }: ProcessDependencies): ProcessSpec {
  const startedAt = machine.now();
  return { ...asked, dir: resolve(cwd, dir), startedAt, deadline: startedAt + limitMs };
}

/**
 * THROWS {@link Refusal} when `spec` may not be started over `deps` for the ticket `key` now.
 * @param dependencies the machine and the streams the command uses
 */
async function refuseUnstartable(dependencies: ProcessDependencies, { key }: Owned, spec: ProcessSpec): Promise<void> {
  const live = await liveUnits(dependencies);
  if (live.includes(processUnit(key, spec.name))) throw new Refusal(`${key} already has a live process ${spec.name}: use \`atomaut process restart ${spec.name}\`, or stop it first`);
  refuseTooMany(live, key);
  if (!isFolder(spec.dir)) throw new Refusal(`${spec.dir} is not a folder`);
  refuseMissingEnvironment(dependencies, spec);
  for (const port of spec.ports) await refuseTakenPort(dependencies, port, live);
}

/** THROWS {@link Refusal} when as many of the `live` units are the ticket `key`'s as a ticket may have. */
function refuseTooMany(live: readonly string[], key: string): void {
  const count = live.filter((unit) => unit.startsWith(processUnit(key, "").replace(/\.service$/, ""))).length;
  if (count >= MAX_LIVE) throw new Refusal(`${key} already has ${count} live processes, the most a ticket may have: stop one first`);
}

/** The live units of ticket processes, read through `machine`. THROWS {@link Refusal} where systemd's user manager does not answer. */
async function liveUnits({ machine }: ProcessDependencies): Promise<readonly string[]> {
  const read = await attemptAsync(() => machine.liveUnits());
  if (read.ok) return read.value;
  throw new Refusal(`a ticket process needs systemd's user manager, which does not answer here (${messageOf(read.error)})`);
}

const isFolder = (path: string): boolean => existsSync(path) && statSync(path).isDirectory();

/** THROWS {@link Refusal} when a variable `spec` names is not set in `env`, the caller's shell. */
function refuseMissingEnvironment({ env }: ProcessDependencies, spec: ProcessSpec): void {
  const missing = spec.env.filter((name) => env[name] === undefined);
  if (missing.length > 0) throw new Refusal(`${missing.join(", ")} is not set in this shell, and the process ${spec.name} is given it by name`);
}

/** THROWS {@link Refusal} when `port` cannot be bound on `machine`, naming the ticket process recorded under `stateDir` that declares it when one of the `live` units does. */
async function refuseTakenPort({ machine, stateDir }: ProcessDependencies, port: number, live: readonly string[]): Promise<void> {
  const problem = await machine.portProblem(port);
  if (problem === null) return;
  const holder = allRecords(stateDir).records.find(({ key, spec }) => live.includes(processUnit(key, spec.name)) && spec.ports.includes(port));
  throw new Refusal(`${problem}${holder === undefined ? "" : ` by ${holder.key}'s process ${holder.spec.name}`}: nothing was started`);
}

/**
 * Start the unit of `spec`, whose folder is `dir`, for the ticket `key` over `deps`. The state is written first, so that the board never finds a unit with no record. A `systemd-run` that was given up on may still have started it, so the
 * unit itself is asked. THROWS {@link Refusal} when systemd does not start it.
 * @param dependencies the machine and the streams the command uses
 * @param key the ticket's key
 * @param startable the process to launch, its folder and its spec
 */
async function launch(dependencies: ProcessDependencies, key: string, startable: Startable): Promise<void> {
  const { dir: directory, spec } = startable;
  const { env, machine } = dependencies;
  const begun = machine.now();
  const state: ProcessState = { status: "starting", begun, at: begun, failures: 0, detail: "" };
  writeState(directory, state);
  const launched = await attemptAsync(() => machine.launch(unitArguments(processUnit(key, spec.name), startable, { now: begun, env })));
  if (launched.ok || (await isLive(dependencies, processUnit(key, spec.name)))) return;
  const why = `systemd did not start it (${messageOf(launched.error)})`;
  writeState(directory, { ...state, status: "stopped", at: machine.now(), detail: why });
  throw new Refusal(why);
}

/** Whether the unit `unit` is one of the live units of ticket processes, read through `dependencies`. THROWS {@link Refusal} where systemd's user manager does not answer. */
async function isLive(dependencies: ProcessDependencies, unit: string): Promise<boolean> {
  const live = await liveUnits(dependencies);
  return live.includes(unit);
}

/**
 * The `systemd-run` arguments that start `unit` at `now` for the process `spec` in `dir`, with the variables `env` has. `Restart=no`, because the supervisor holds the tries. It has no `PartOf` and is not in the runs' slice: it outlives herdr and the run, and
 * the board counts it as a service outside the runs. A variable is passed by name, so no value is on a command line. The one exception is the session bus (HEY-294), switched off with its
 * value unless the caller passed its own: a unit inherits no pane's environment, so its browser would leave it. PURE.
 * @param unit the unit's name
 * @param startable the process, its folder and its spec
 * @param options the time and the environment the arguments are read at
 */
export function unitArguments(unit: string, startable: Startable, options: UnitArgumentsOptions): string[] {
  const { dir: directory, spec } = startable;
  const { now, env } = options;
  const seconds = Math.ceil((spec.deadline - now + BACKSTOP_MS) / MS_PER_SECOND);
  const properties = ["Restart=no", `RuntimeMaxSec=${seconds}`, "KillMode=control-group", "TimeoutStopSec=20", "CollectMode=inactive-or-failed", "OOMPolicy=continue", "OOMScoreAdjust=500"];
  const names = [...new Set([...PASSED_ENV.filter((name) => env[name] !== undefined), ...spec.env])];
  const bus = spec.env.includes(SESSION_BUS_ENV) ? [] : [`--setenv=${SESSION_BUS_ENV}=${NO_SESSION_BUS}`];
  return ["--quiet", `--unit=${unit}`, "--service-type=exec", ...properties.map((each) => `--property=${each}`), ...names.map((name) => `--setenv=${name}`), ...bus, "--", process.execPath, SUPERVISOR, directory];
}

/**
 * Wait until the process `spec` in `dir`, of the ticket `key`, answers on what it declares, say over `deps` how it is, and answer the exit code: it is an error only when it failed.
 * @param dependencies the machine and the streams the command uses
 * @param key the ticket's key
 * @param startable the process, its folder and its spec
 */
async function untilReady(dependencies: ProcessDependencies, key: string, startable: Startable): Promise<number> {
  const { dir: directory, spec } = startable;
  const isReady = await doesBecomeReady(dependencies, directory, spec);
  const state = readState(directory);
  if (state === null || !isLiveStatus(state.status)) return notRunning(dependencies, { dir: directory, spec }, state);
  const how = isReady ? "is running" : `is not ready yet (${state.status}); it was left running`;
  dependencies.out(`${spec.name} ${how}, until ${new Date(spec.deadline).toISOString()}\nunit ${processUnit(key, spec.name)}\nlog: atomaut process log ${spec.name}  (${directory})`);
  return 0;
}

/**
 * Look at the process `spec` in `dir`, over `deps`, until it answers, has ended or {@link READY_MS} have passed; answers whether it answers.
 * @param dependencies the machine and the streams the command uses
 * @param directory the folder of the process
 */
async function doesBecomeReady(dependencies: ProcessDependencies, directory: string, spec: ProcessSpec): Promise<boolean> {
  const until = dependencies.machine.now() + READY_MS;
  while (dependencies.machine.now() < until && isLiveStatus(readState(directory)?.status ?? "stopped")) {
    await dependencies.machine.wait(READY_LOOK_MS);
    if (await doesAnswer(dependencies, directory, spec)) return true;
  }
  return false;
}

/**
 * Say through `err` that the process `spec` in `dir` ended as `state` says, with the end of its output, and answer the exit code.
 * @param dependencies the machine and the streams the command uses
 * @param startable the process, its folder and its spec
 * @param state the state the process ended in, or null when it cannot be read
 */
function notRunning(dependencies: ProcessDependencies, startable: Startable, state: ProcessState | null): number {
  const { err } = dependencies;
  const { dir: directory, spec } = startable;
  const how = state === null ? "its state cannot be read" : [state.status, state.detail].filter(Boolean).join(": ");
  err([`process: ${spec.name} is not running (${how})`, ...lastLines(directory, FAILED_LOG_LINES)].join("\n"));
  return state?.status === "ended" ? 0 : REFUSED_EXIT;
}

/**
 * Whether the process in `dir` runs and answers `machine` on every port and the health address of `spec`; one that declares neither is asked only to have run a moment.
 * @param directory the folder of the process
 */
async function doesAnswer({ machine }: ProcessDependencies, directory: string, spec: ProcessSpec): Promise<boolean> {
  const state = readState(directory);
  if (state?.status !== "running") return false;
  if (spec.ports.length === 0 && spec.health === null) return machine.now() - state.at >= SETTLED_MS;
  const open = await Promise.all(spec.ports.map((port) => machine.accepts(port)));
  return open.every(Boolean) && (spec.health === null || machine.isHealthy(spec.health));
}

/** `process list`, over `deps`: the processes of the ticket `owned`, live and ended, as lines, or as JSON when `argv` asks. */
async function list({ deps, argv, owned }: Call): Promise<number> {
  const live = await liveUnits(deps);
  const now = deps.machine.now();
  const records = recordsOf(owned.ticketDir, owned.key).map((record) => ({ record, status: boardsEnd(record) ?? (isLost(record, live) ? "lost" : record.state.status) }));
  if (argv.includes("--json")) deps.out(JSON.stringify(records.map(({ record: { dir: directory, spec, state }, status }) => ({ ...spec, ...state, status, folder: directory }))));
  else deps.out(records.length === 0 ? `${owned.key} has no processes` : records.map(({ record, status }) => recordLine(record, status, now)).join("\n"));
  return 0;
}

/** Whether the process `spec` of the ticket `key` says in its `state` that it lives, and none of the `live` units is its. PURE. */
const isLost = ({ key, spec, state }: ProcessRecord, live: readonly string[]): boolean => isLiveStatus(state.status) && !live.includes(processUnit(key, spec.name));

/** `process log`: the end of the output of the process `call` names. */
async function log(call: Call): Promise<number> {
  const { dir: directory } = namedRecord(call);
  const lines = linesOf(call.argv);
  if (lines === null) throw new Refusal(`--lines must be a whole number of at least 1\n${USAGE}`, USAGE_EXIT);
  call.deps.out(lastLines(directory, lines).join("\n"));
  return 0;
}

/** The process the arguments `argv` name, of the ticket `owned`. THROWS {@link Refusal} when it has none of that name. */
function namedRecord({ argv, owned }: Call): ProcessRecord {
  const [name, ...more] = argv.filter((each) => !each.startsWith("--"));
  if (name === undefined || more.length > 0) throw new Refusal(`one process's name is needed\n${USAGE}`, USAGE_EXIT);
  const record = recordsOf(owned.ticketDir, owned.key).find(({ spec }) => spec.name === name);
  if (record === undefined) throw new Refusal(`${owned.key} has no process ${name}: \`atomaut process list\` names the ones it has`);
  return record;
}

/** `process restart`: end the process `call` names if it lives, and start it again as it was, to the limit it already had. */
async function restart(call: Call): Promise<number> {
  const { deps, owned } = call;
  const { dir: directory, spec } = namedRecord(call);
  if (deps.machine.now() >= spec.deadline) throw new Refusal(`${spec.name}'s time limit (${spec.limit}) has passed: start it again with a new --limit`);
  refuseMissingEnvironment(deps, spec);
  await alone(deps, owned, () => stopAndLaunch(deps, owned, { dir: directory, spec }));
  return untilReady(deps, owned.key, { dir: directory, spec });
}

/**
 * Stop the process of `startable`, over `dependencies`, say so when it had to be killed, and start it again for the ticket `owned`.
 * @param dependencies the machine and the streams the command uses
 * @param owned the ticket the process is for
 * @param startable the process, its folder and its spec
 */
async function stopAndLaunch(dependencies: ProcessDependencies, owned: Owned, startable: Startable): Promise<void> {
  const { dir: directory, spec } = startable;
  const { killed } = await stopUnit(dependencies, processUnit(owned.key, spec.name), directory);
  if (killed !== "") dependencies.out(`${spec.name} was ${killed}`);
  refuseTooMany(await liveUnits(dependencies), owned.key);
  await launch(dependencies, owned.key, startable);
}

/** `process stop`: end the process `call` names and everything it started. One that has ended is left as it is. */
async function stop(call: Call): Promise<number> {
  const { deps, owned } = call;
  const { dir: directory, spec, state } = namedRecord(call);
  const { wasLive, killed } = await alone(deps, owned, () => stopUnit(deps, processUnit(owned.key, spec.name), directory));
  const how = killed === "" ? "" : ` (${killed})`;
  deps.out(wasLive ? `${spec.name} stopped, with ${limitLeft(spec, deps.machine)} left of its limit${how}` : `${spec.name} had already ended (${isLiveStatus(state.status) ? "lost" : state.status})`);
  return 0;
}

/**
 * How much of the limit of `spec` is left at the clock of `machine`, in hours and minutes. PURE over that clock.
 * @param spec the process whose limit is read
 * @param machine the clock the limit is read from
 */
function limitLeft(spec: ProcessSpec, machine: ProcessMachine): string {
  return hoursAndMinutes(Math.max(0, spec.deadline - machine.now()));
}

/**
 * Stop `unit`, whose process is in `dir`, over `deps`, and answer whether it lived and what its supervisor said of having to kill it. `stopped` is written first, so the supervisor and the board both take the end for the stop it is, and what stood before is put back when systemd refuses.
 * THROWS {@link Refusal} when it still lives after.
 * @param dependencies the machine and the streams the command uses
 * @param unit the unit to stop
 * @param directory the folder of the process
 */
async function stopUnit(dependencies: ProcessDependencies, unit: string, directory: string): Promise<Stopping> {
  const { machine } = dependencies;
  const before = readState(directory);
  if (before === null || !(await isLive(dependencies, unit))) return { wasLive: false, killed: "" };
  const stopped: ProcessState = { ...before, status: "stopped", at: machine.now(), detail: "" };
  writeState(directory, stopped);
  const asked = await attemptAsync(() => machine.stop(unit));
  if (asked.ok || !(await isLive(dependencies, unit))) return { wasLive: true, killed: killOf(readState(directory)) };
  writeState(directory, before);
  throw new Refusal(`systemd did not stop it (${messageOf(asked.error)})`);
}

/** What `state` says of a kill, or "": a supervisor's last word of the command, written as the stop began, is none. PURE. */
const killOf = (state: ProcessState | null): string => (state?.detail === KILLED ? KILLED : "");

/** The verbs that take `--ticket=`, from the Owner's shell. */
const OWNERS_VERBS: ReadonlySet<string> = new Set(["list", "log", "stop"]);

const VERBS: Readonly<Record<string, Verb>> = { start, list, log, restart, stop };
