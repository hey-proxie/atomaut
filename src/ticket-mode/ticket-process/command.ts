// @ts-check
/**
 * `atomaut process start|list|log|restart|stop`: a server a run needs for longer than its session is owned by its TICKET. Each runs in a transient systemd user service of its own, `atomaut-ticket-<KEY>-<name>.service`, outside the run's scope,
 * herdr's unit and the instance's, so restarting any of them does not reach it. A supervisor in the unit (`supervisor.ts`) holds the retries and the time limit; the board stops what a finished ticket left (`pass.ts`).
 *
 * IT TALKS TO SYSTEMD AND TO FILES, NOT TO THE BOARD, so it works while the board restarts.
 */
import { existsSync, statSync } from "node:fs";

import { attemptAsync } from "../../lib/attempt.ts";
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import { ticketStateDirectoryOf } from "../jobserver/ticket-state-directory.ts";
import type { Call, ProcessDependencies, Startable, Verb } from "./command.types.ts";
import { liveUnits } from "./command/live-units.ts";
import { untilReady } from "./command/readiness.ts";
import { RefusalError, REFUSED_EXIT, USAGE, USAGE_EXIT } from "./command/refusal.ts";
import { launch,refuseMissingEnvironment, refuseTooMany, specOf, startNew } from "./command/starting.ts";
import { limitLeft,stopUnit } from "./command/stopping.ts";
import { withTicketLock } from "./command/ticket-lock.ts";
import { liveMachine } from "./machine.ts";
import { lastLines } from "./output-log.ts";
import { ownedBy } from "./owner.ts";
import type { Owned } from "./owner.types.ts";
import { isLiveStatus, processDirectory, processUnit,recordsOf, UnreadableRecordError } from "./record.ts";
import type { ProcessRecord } from "./record.types.ts";
import { linesOf,ownArguments, startRequestOf, valueOf } from "./request.ts";
import { boardsEnd, recordLine } from "./words.ts";

const FLAGS = ["--name=", "--limit=", "--dir=", "--port=", "--health=", "--env=", "--json", "--lines=", "--ticket="];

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
  if (!(error instanceof RefusalError || error instanceof UnreadableRecordError)) throw error;
  dependencies.err(`process: ${error.message}`);
  return error instanceof RefusalError ? error.code : REFUSED_EXIT;
}

/** The machine this is typed on. */
function liveDependencies(): ProcessDependencies {
  const { env } = process;
  return { env, cwd: process.cwd(), stateDir: ticketStateDirectoryOf(env), machine: liveMachine(), out: (line) => void process.stdout.write(`${line}\n`), err: (line) => void process.stderr.write(`${line}\n`) };
}

/**
 * Do what `verb` says with `argv` over `deps`, for the ticket the caller acts for. THROWS {@link RefusalError}.
 * @param verb the verb the command was given
 * @param argv the arguments after the verb
 * @param dependencies the machine and the streams the command uses
 */
async function actOn(verb: string, argv: readonly string[], dependencies: ProcessDependencies): Promise<number> {
  const act = Object.hasOwn(VERBS, verb) ? VERBS[verb] : undefined;
  if (act === undefined) throw new RefusalError(`${verb === "" ? "a verb is needed" : `${verb} is not a verb of process`}\n${USAGE}`, USAGE_EXIT);
  const named = valueOf(ownArguments(argv), "ticket");
  if (named !== null && !OWNERS_VERBS.has(verb)) throw new RefusalError(`--ticket is for ${[...OWNERS_VERBS].join(", ")} only: a process is started and restarted by its ticket's run`);
  const owned = ownedBy({ ticket: dependencies.env.ATOMAUT_TICKET || null, unit: dependencies.machine.callerUnit(), named }, dependencies.stateDir);
  if (typeof owned === "string") throw new RefusalError(owned);
  return act({ deps: dependencies, argv, owned });
}

/** `process start`, over `deps`: check what `argv` asks, start it for the ticket `owned`, and wait until it is ready. */
async function start({ deps, argv, owned }: Call): Promise<number> {
  const request = startRequestOf(argv);
  if (typeof request === "string") throw new RefusalError(`${request}\n${USAGE}`, USAGE_EXIT);
  const spec = specOf(request, deps);
  const startable = { dir: processDirectory(owned.ticketDir, spec.name), spec, refuseFolder: () => refuseNoFolder(spec.dir) };
  await withTicketLock(deps, owned, () => startNew(deps, owned, startable));
  return untilReady(deps, owned.key, startable);
}

/** THROWS {@link RefusalError} when `path`, which the caller named, is not a folder. The board's own starts name their ticket's folder. */
function refuseNoFolder(path: string): void {
  if (!existsSync(path) || !statSync(path).isDirectory()) throw new RefusalError(`${path} is not a folder`);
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
  if (lines === null) throw new RefusalError(`--lines must be a whole number of at least 1\n${USAGE}`, USAGE_EXIT);
  call.deps.out(lastLines(directory, lines).join("\n"));
  return 0;
}

/** The process the arguments `argv` name, of the ticket `owned`. THROWS {@link RefusalError} when it has none of that name. */
function namedRecord({ argv, owned }: Call): ProcessRecord {
  const [name, ...more] = argv.filter((each) => !each.startsWith("--"));
  if (name === undefined || more.length > 0) throw new RefusalError(`one process's name is needed\n${USAGE}`, USAGE_EXIT);
  const record = recordsOf(owned.ticketDir, owned.key).find(({ spec }) => spec.name === name);
  if (record === undefined) throw new RefusalError(`${owned.key} has no process ${name}: \`atomaut process list\` names the ones it has`);
  return record;
}

/** `process restart`: end the process `call` names if it lives, and start it again as it was, to the limit it already had. */
async function restart(call: Call): Promise<number> {
  const { deps, owned } = call;
  const { dir: directory, spec } = namedRecord(call);
  if (deps.machine.now() >= spec.deadline) throw new RefusalError(`${spec.name}'s time limit (${spec.limit}) has passed: start it again with a new --limit`);
  refuseMissingEnvironment(deps, spec);
  await withTicketLock(deps, owned, () => stopAndLaunch(deps, owned, { dir: directory, spec }));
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
  const { wasLive, killed } = await withTicketLock(deps, owned, () => stopUnit(deps, processUnit(owned.key, spec.name), directory));
  const how = killed === "" ? "" : ` (${killed})`;
  deps.out(wasLive ? `${spec.name} stopped, with ${limitLeft(spec, deps.machine)} left of its limit${how}` : `${spec.name} had already ended (${isLiveStatus(state.status) ? "lost" : state.status})`);
  return 0;
}

/** The verbs that take `--ticket=`, from the Owner's shell. */
const OWNERS_VERBS: ReadonlySet<string> = new Set(["list", "log", "stop"]);

const VERBS: Readonly<Record<string, Verb>> = { start, list, log, restart, stop };
