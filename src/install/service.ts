// @ts-check
import { parseArgs } from "node:util";
import { existsSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { basename } from "node:path";
import { COMMANDS } from "../commands.ts";
import { attempt } from "../lib/attempt.ts";
import { readLiveRuns } from "./instance-queue.ts";
import { cgroupPath, hostHerdrPlace } from "./herdr/herdr-place.ts";
import { REFUSED_EXIT } from "./refused-exit.ts";
import { readOrNull, TOOL_ROOT } from "./paths.ts";
import type { Env as Environment } from "./paths.types.ts";
import type { UnitEnvironment } from "./service/unit-environment.types.ts";
import type { Cli, HerdrStart, MainOptions, RenameOptions, RenameSeams, WarnLine } from "./service.types.ts";
import { procPortHost } from "./terminal-holder/proc-host.ts";
import { toolEntryOf } from "./tool-copy/tool-versions.ts";
import { writeAtomic } from "./write-atomic.ts";
import { ServiceRefusal } from "./service/service-refusal.ts";
import { defaultRun } from "./service/command-runs.ts";
import { herdrSessionOfHost } from "./service/host-file-reads.ts";
import { isLoaded, isOwnUpdaterJob, LABEL_NOT_LOADED } from "./service/launchd-control.ts";
import { areUpdatesMarkedOff, hasOldUnit, ioWeightWarning, isOldScheduleActive, oldUnitNames, serviceName, serviceState, unitProblem } from "./service/service-state.ts";
import { oldUnitEnvironment } from "./service/service-state.ts";
import { SERVICE_NAMES, UPDATER, type ServiceName } from "./service/service-types.ts";
import type { LaunchdAgent, ServiceDeps as ServiceDependencies, ServiceState } from "./service/index.types.ts";
import { unitFor } from "./service/unit-files.ts";
import { installUnit, startService, stopService } from "./service/unit-install.ts";

export { ServiceRefusal } from "./service/service-refusal.ts";
export { UPDATE_INTERVAL_SECONDS } from "./tool-copy/tool-versions.ts";
export { SERVICE_COMMANDS, WATCHDOG_INTERVAL_SECONDS, servicePath, updateChannel, updateChannelPath } from "./service/unit-programs.ts";
export { SERVICE_NAMES, TOOL_SERVICES, UPDATER } from "./service/service-types.ts";
export type { ServiceName } from "./service/service-types.ts";
export type { Companion, DisabledProbe, Run, RunResult, ScheduleNames, ServiceDeps, ServiceState, Started, Unit, UpdateChannel } from "./service/index.types.ts";
export { runWithin } from "./service/command-runs.ts";
export { herdrSessionOfHost } from "./service/host-file-reads.ts";
export { CLAUDE_ENV_LINE, CLAUDE_ENV_UNITS, unitFor } from "./service/unit-files.ts";
export { didReloadRewrittenLaunchd } from "./service/launchd-control.ts";
export { activeForMs, areUpdatesMarkedOff, areUpdatesOff, disabledProbe, hasOldUnit, ioWeightWarning, oldUnitEnvironment, oldUnitNames, serviceName, serviceState, serviceStateAsync, unitProblem, UPDATER_NAMES } from "./service/service-state.ts";
export { keepRunsSlice, resetFailed } from "./service/systemd-control.ts";
export { reapplyServes, TailnetRefusal } from "./service/exposure-serving.ts";
export type { ServeCheck } from "./service/exposure-serving.types.ts";
export { prepareUnit, registerService, reloadService, restartFreedTerminal, restartService, runAutoUpdateNow, startService, stopService, didUnloadLaunchdService } from "./service/unit-install.ts";

/**
 * The rename migration an update runs: each service whose OLD-named unit is on this machine has it stopped, its new-named unit written, enabled
 * and started in its place, carrying the old unit's `PATH` and `GH_CONFIG_DIR` (HEY-179),
 * because the caller's environment — an updater's — may be a shell's.
 *
 * THE OLD FILE IS THE MARK OF AN UNFINISHED RENAME (HEY-280): it goes last, so a run that was killed anywhere before leaves it, and the next run
 * does that service again from the start, whatever stands beside it.
 *
 * HERDR IS MOVED ONLY WHEN NO RUN IS LIVE IN IT: a new unit started beside a running old server ends every pane, and while runs are live the
 * migration waits for the next quiet update. When the old unit is stopped and no server runs outside it either, there is no pane to lose, so its
 * rename is finished. A queue that cannot be read (null) is a machine with no org to hold, so herdr migrates. One service's refusal is said on `warn` and the others go on.
 *
 * AN UPDATE A PERSON RUNS INSIDE AN OLD UNIT, such as in a pane of herdr, does not rename that unit: stopping it would end the update.
 * @param dependencies the machine
 * @param options the services to rename, the live-runs reader and where warnings go
 * @param options.names the services to rename, or every one when none are given
 * @param options.liveRuns the reader of the instance's live runs, or the queue's own when none is given
 * @param options.warn where warnings go
 * @returns one line per migrated service; none when nothing carried an old name
 */
export function migrateRenamedUnits(dependencies: ServiceDependencies, options: RenameOptions = {}): string[] {
  const { names = SERVICE_NAMES, liveRuns = () => readLiveRuns(dependencies.env), warn = console.error } = options;
  const lines: string[] = [];
  for (const name of names) {
    const moved = attempt(() => migrateOneRenamedUnit(name, dependencies, { liveRuns, warn }));
    if (moved.ok) {lines.push(...moved.value);}
    else {warn(`atomaut update: the unit rename for ${name} was not finished: ${(moved.error as Error).message}`);}
  }
  return lines;
}

/**
 * One service's rename: the new-named unit takes the place of the old-named ones. Returns the line to say, or none when
 * the service carries no old name here, its old herdr server holds live runs, or it is the auto-update and a person turned that off.
 * @param name the service
 * @param dependencies the machine
 * @param seams the live-runs reader and where warnings go
 * @param seams.liveRuns the reader of the instance's live runs
 * @param seams.warn where warnings go
 */
function migrateOneRenamedUnit(name: ServiceName, dependencies: ServiceDependencies, seams: RenameSeams): string[] {
  const old = oldUnitNames(name);
  if (!hasOldUnit(name, dependencies) || isRunningInsideOldUnit(name, dependencies, seams.warn)) return [];
  if (name === UPDATER && areUpdatesMarkedOff(dependencies) && !isOldScheduleActive(dependencies)) return [];
  if (name === "herdr" && canHoldPanes(dependencies) && hasLiveRunsHold(seams)) return [];
  const moved = unitFor(name, { ...dependencies, env: keepingOwnEnvironment(dependencies.env, oldUnitEnvironment(name, dependencies)) });
  if (isOwnUpdaterJob(old.launchd, dependencies) && isLoadedAsWritten({ name, unit: moved, deps: dependencies })) return [];
  installUnit(name, { unit: moved, warn: seams.warn }, dependencies);
  return [`moved ${name} from its old unit (${old.systemd}, ${old.launchd}) to the new name, enabled and started`];
}

/**
 * Whether this process runs inside the old unit of `name`, which is said on `warn`. The auto-update's is left out: it is never stopped.
 * @param name the service
 * @param dependencies the machine
 * @param warn where a unit that keeps its old name is said
 */
function isRunningInsideOldUnit(name: ServiceName, dependencies: ServiceDependencies, warn: WarnLine): boolean {
  const old = oldUnitNames(name);
  const isInside = dependencies.platform === "darwin"
    ? dependencies.env.XPC_SERVICE_NAME === old.launchd
    : (cgroupPath(dependencies.read("/proc/self/cgroup") ?? "") ?? "").split("/").includes(old.systemd);
  if (name === UPDATER || !isInside) return false;
  warn(`atomaut update: this update runs inside the old ${name} unit, and stopping that would end it, so the unit keeps its old name; the next update from outside it renames it`);
  return true;
}

/**
 * Whether a herdr server that a new unit would start beside may be running: in the old-named unit, or outside any unit, as one an older instance
 * started is.
 * @param dependencies the machine
 */
const canHoldPanes = (dependencies: ServiceDependencies): boolean => isOldHerdrUp(dependencies) || !["none", "unit"].includes(hostHerdrPlace(dependencies, herdrSessionOfHost(dependencies)).kind);

/**
 * Whether launchd has the agent's job loaded and its plist is the one it would be written with.
 * @param agent the service, its unit and the machine
 */
const isLoadedAsWritten = (agent: LaunchdAgent): boolean => agent.deps.read(agent.unit.path) === agent.unit.text && isLoaded(agent);

/**
 * Whether the old-named herdr unit may still hold panes: anything but an answer that says it is stopped.
 * @param dependencies the machine
 */
function isOldHerdrUp(dependencies: ServiceDependencies): boolean {
  const old = oldUnitNames("herdr");
  if (dependencies.platform === "darwin") {
    const printed = dependencies.run("launchctl", ["print", `gui/${dependencies.uid}/${old.launchd}`]);
    return !LABEL_NOT_LOADED.includes(printed.status) && !/^\s*state = not running\s*$/m.test(printed.stdout);
  }
  return !["inactive", "failed", "unknown"].includes(dependencies.run("systemctl", ["--user", "is-active", old.systemd]).stdout.trim());
}

/**
 * Whether herdr's runs are live, saying on `warn` that its unit keeps its old name while they are. A queue that cannot be read holds no runs.
 * @param seams the live-runs reader and where warnings go
 * @param seams.liveRuns the reader of the instance's live runs
 * @param seams.warn where warnings go
 */
function hasLiveRunsHold(seams: RenameSeams): boolean {
  const live = seams.liveRuns();
  if (live === null || live === 0) return false;
  seams.warn(`atomaut update: the herdr unit keeps its old name while ${live} ${live === 1 ? "run is" : "runs are"} live; it migrates on the next quiet update`);
  return true;
}

/**
 * The caller's `env` with the old unit's `PATH` and `GH_CONFIG_DIR` over it (HEY-179): what `atomaut start` gave the unit beats the shell
 * that runs the migration.
 * @param environment the caller's environment
 * @param own the old unit's environment, or null when it cannot be read
 */
function keepingOwnEnvironment(environment: Environment, own: UnitEnvironment | null): Environment {
  if (own === null) return environment;
  return { ...environment, PATH: own.PATH ?? environment.PATH, GH_CONFIG_DIR: own.GH_CONFIG_DIR };
}

const STATE_WORDS: Readonly<Record<ServiceState, string>> = { "not-registered": "not registered", stopped: "stopped", running: "running" };
/** `status`'s exit code when the service does not run, as an init script's `status` answers. */
const NOT_RUNNING = 3;

/**
 * `atomaut start|stop|status [herdr|instance|ui|terminal|auto-update]`, and `start herdr --move`.
 * It is called from `service-cli.ts`, never by a top-level `await` in this file: `herdr-move.ts` imports this file and is imported by `main`, so each would wait on the other and Node would exit 13 on `start herdr`.
 * @param argv the arguments after the program name
 * @param dependencies the machine
 * @param options the lines' writer and a test's seams for the move of herdr
 * @param options.out where the lines go
 * @param options.moveDeps a test's seams for the move of herdr
 * @returns the exit code
 */
// eslint-disable-next-line unicorn/prefer-options-parameter -- main is called positionally by its many callers, with the machine as the second argument, so an options object would change all of them
export async function main(argv: string[], dependencies: ServiceDependencies = defaultServiceDependencies(), { out = console, moveDeps }: MainOptions = {}): Promise<number> {
  try {
    return await runAction(argv, { deps: dependencies, out, moveDeps });
  } catch (error) {
    out.error(`atomaut: ${(error as Error).message}`);
    return REFUSED_EXIT;
  }
}

/** What an action runs with: the machine's seams, where its lines go, and a test's seams for the move of herdr. */

/** Runs the action `argv` names with `cli`. @returns the exit code */
async function runAction(argv: string[], cli: Cli): Promise<number> {
  const { action, name, move } = commandLineOf(argv);
  if (action === "start" && name === "herdr") return startHerdrService({ move }, cli);
  if (action === "start") return startAndReport(name, cli);
  if (action === "stop") return stopAndReport(name, cli);
  if (action === "status") return reportStatus(name, cli);
  throw new ServiceRefusal(`\`${action ?? ""}\` is not start, stop or status`);
}

/** The action, the service and `--move` that `argv` gives. REFUSES a second service, an unknown one, and `--move` on anything but `start herdr`. */
function commandLineOf(argv: string[]) {
  const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { move: { type: "boolean", default: false } } });
  const [action, word, ...extra] = positionals;
  if (extra.length > 0) throw new ServiceRefusal(`one service at a time, and \`${extra.join(" ")}\` is extra`);
  const name = serviceName(word);
  if (values.move && !(action === "start" && name === "herdr")) throw new ServiceRefusal("--move is for `atomaut start herdr`, which moves a herdr server that runs outside its unit");
  return { action, name, move: values.move };
}

/**
 * `start herdr` has its own path, over `deps`, saying to `out`: a server outside the unit is refused unless `move`, and a start never restarts the one in the unit. `moveDeps` are a test's.
 * `herdr-move.ts` is a DYNAMIC import, and it imports this file: this file must never be an entry module again (`service-cli.ts` is), or the import waits on the entry's own `await main()` and nothing settles (A11-225).
 * With `--move`, the result line is said by `startHerdr` after its four steps, so nothing more is printed here.
 * @param dependencies the machine's seams
 * @param dependencies.move whether the herdr service is moved as well as started
 */
async function startHerdrService({ move }: HerdrStart, { deps: dependencies, out, moveDeps }: Cli): Promise<number> {
  const { defaultMoveDependencies, startHerdr } = await import("./herdr/herdr-move.ts");
  const started = await startHerdr({ move }, moveDeps ?? defaultMoveDependencies(dependencies), (line) => out.log(line));
  if (!move) out.log(`started the herdr service (${started.manager} ${started.id}), logging to ${started.log ?? "`journalctl --user -u atomaut-herdr`"}`);
  for (const line of ioWeightWarning(dependencies)) out.error(`atomaut: ${line}`);
  return 0;
}

async function startAndReport(name: ServiceName, { deps: dependencies, out }: Cli): Promise<number> {
  const unit = await startService(name, dependencies);
  const journal = unit.companion === null ? unit.id : basename(unit.companion.path);
  const where = unit.address === null ? "" : `, served at ${unit.address}`;
  out.log(`started the ${name} service (${unit.manager} ${unit.id})${where}${unit.log ? `, logging to ${unit.log}` : `, logging to \`journalctl --user -u ${journal}\``}`);
  if (name === "instance") for (const line of ioWeightWarning(dependencies)) out.error(`atomaut: ${line}`);
  return 0;
}

async function stopAndReport(name: ServiceName, { deps: dependencies, out }: Cli): Promise<number> {
  const isMarkedOnly = !dependencies.exists(unitFor(name, dependencies).path) && !hasOldUnit(name, dependencies);
  await stopService(name, dependencies);
  if (isMarkedOnly) {
    out.log(`the ${name} service is not registered; it is marked as off on purpose until \`atomaut start ${name}\``);
    return 0;
  }
  const panes = name === "herdr" ? "; every pane and agent it held ended" : "";
  out.log(`stopped the ${name} service${panes}; it will not start at login until \`atomaut start ${name}\``);
  return 0;
}

function reportStatus(name: ServiceName, { deps: dependencies, out }: Cli): number {
  const state = serviceState(name, dependencies);
  const unit = unitFor(name, dependencies);
  const problem = unitProblem(name, dependencies);
  out.log(`${name}: ${STATE_WORDS[state]} (${unit.manager} ${unit.id})${problem === null ? "" : `. ${problem}. \`atomaut start ${name}\` writes the unit again`}`);
  return state === "running" ? 0 : NOT_RUNNING;
}

export function defaultServiceDependencies(): ServiceDependencies {
  return Object.freeze({
    platform: process.platform, env: process.env, home: homedir(), uid: userInfo().uid, node: process.execPath, toolRoot: toolEntryOf(TOOL_ROOT),
    run: defaultRun, exists: existsSync, read: readOrNull, write: (path, text) => writeAtomic(path, text, 0o644), commands: COMMANDS,
    user: userInfo().username,
    portHost: procPortHost(),
  });
}
