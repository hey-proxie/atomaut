// @ts-check
import { existsSync } from "node:fs";
import { homedir, userInfo } from "node:os";

import { COMMANDS } from "../commands.ts";
import { attempt } from "../lib/attempt.ts";
import { cgroupPath, hostHerdrPlace } from "./herdr/herdr-place.ts";
import { readLiveRuns } from "./instance-queue.ts";
import { readOrNull, TOOL_ROOT } from "./paths.ts";
import type { Environment } from "./paths.types.ts";
import type { RenameOptions, RenameSeams, WarnLine } from "./service.types.ts";
import { defaultRun } from "./service/command-runs.ts";
import { herdrSessionOfHost } from "./service/host-file-reads.ts";
import type { LaunchdAgent, ServiceDependencies } from "./service/index.types.ts";
import { isLoaded, isOwnUpdaterJob, LABEL_NOT_LOADED } from "./service/launchd-control.ts";
import { areUpdatesMarkedOff, hasOldUnit, isOldScheduleActive, oldUnitEnvironment, oldUnitNames } from "./service/service-state.ts";
import { SERVICE_NAMES, type ServiceName, UPDATER } from "./service/service-types.ts";
import type { UnitEnvironment } from "./service/unit-environment.types.ts";
import { unitFor } from "./service/unit-files.ts";
import { installUnit } from "./service/unit-install.ts";
import { procPortHost } from "./terminal-holder/proc-host.ts";
import { toolEntryOf } from "./tool-copy/tool-versions.ts";
import { writeAtomic } from "./write-atomic.ts";

export { runWithin } from "./service/command-runs.ts";
export { reapplyServes } from "./service/exposure-serving.ts";
export type { ServeCheck } from "./service/exposure-serving.types.ts";
export { herdrSessionOfHost } from "./service/host-file-reads.ts";
export type { Companion, DisabledProbe, Run, RunResult, ScheduleNames, ServiceDependencies, ServiceState, Started, Unit, UpdateChannel } from "./service/index.types.ts";
export { didReloadRewrittenLaunchd } from "./service/launchd-control.ts";
export { ServiceRefusalError } from "./service/service-refusal.ts";
export { activeForMs, areUpdatesMarkedOff, areUpdatesOff, disabledProbe, hasOldUnit, ioWeightWarning, oldUnitEnvironment, oldUnitNames, serviceName, serviceState, serviceStateAsync, unitProblem, UPDATER_NAMES } from "./service/service-state.ts";
export type { ServiceName } from "./service/service-types.ts";
export { SERVICE_NAMES, TOOL_SERVICES, UPDATER } from "./service/service-types.ts";
export { keepRunsSlice, resetFailed } from "./service/systemd-control.ts";
export { CLAUDE_ENV_LINE, CLAUDE_ENV_UNITS, unitFor } from "./service/unit-files.ts";
export { didUnloadLaunchdService, prepareUnit, registerService, reloadService, restartFreedTerminal, restartService, runAutoUpdateNow, startService, stopService } from "./service/unit-install.ts";
export { SERVICE_COMMANDS, servicePath, updateChannel, updateChannelPath, WATCHDOG_INTERVAL_SECONDS } from "./service/unit-programs.ts";
export { UPDATE_INTERVAL_SECONDS } from "./tool-copy/tool-versions.ts";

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

export function defaultServiceDependencies(): ServiceDependencies {
  return Object.freeze({
    platform: process.platform, env: process.env, home: homedir(), uid: userInfo().uid, node: process.execPath, toolRoot: toolEntryOf(TOOL_ROOT),
    run: defaultRun, exists: existsSync, read: readOrNull, write: (path, text) => writeAtomic(path, text, 0o644), commands: COMMANDS,
    user: userInfo().username,
    portHost: procPortHost(),
  });
}
