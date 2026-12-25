/**
 * module: how the board reads this machine's auto-update (HEY-280), and starts it again after a rename that was cut short
 *
 * NO CALL HERE IS SYNCHRONOUS: it runs on the board's thread. A service manager that gives no answer makes the state `unknown`, because a failed read is not a missing timer.
 */
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { areUpdatesMarkedOff, defaultServiceDeps as defaultServiceDependencies, disabledProbe, hasOldUnit, oldUnitEnv as oldUnitEnvironment, oldUnitNames, type ScheduleNames, type ServiceDeps as ServiceDependencies, serviceStateAsync, unitFor, UPDATER, UPDATER_NAMES } from "../../install/service.ts";
import type { AutoUpdateSeams, Call, Machine, UpdaterState } from "./reads.types.ts";
import { isUpdateRunning } from "../../install/tool-copy/tool-install.ts";
import { toolDir as toolDirectory } from "../../install/tool-copy/tool-versions.ts";
import { readUpdateStatus, updateStatusPath } from "../../install/update/update-safety.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { realExecAsync } from "../../plugins/real-seams.ts";
import { stateCall } from "../board-routes/host-route.ts";

/** The longest `atomaut start auto-update` may take. */
const START_MS = 60_000;
const MS_PER_SECOND = 1000;

/** What `is-active` says of a timer that runs, and of a oneshot service while its program does. */
const ACTIVE: ReadonlySet<string> = new Set(["active", "activating"]);

/** This machine's auto-update. */
export function liveAutoUpdateSeams(): AutoUpdateSeams {
  const dependencies = defaultServiceDependencies();
  return {
    startedAt: Date.now() - process.uptime() * MS_PER_SECOND,
    state: () => updaterState(dependencies, stateCall),
    status: () => readUpdateStatus(updateStatusPath(process.env, homedir())),
    start: () => startAutoUpdate(dependencies, oldEnvironmentOf(dependencies)),
  };
}

/**
 * How the auto-update of a machine stands.
 * @param dependencies the machine
 * @param call how its service manager is asked
 * @param isUpdating whether an update holds the machine's lock now
 */
export async function updaterState(dependencies: ServiceDependencies, call: Call, isUpdating = (): boolean => isUpdateRunning(toolDirectory(dependencies.env, dependencies.home), dependencies.read)): Promise<UpdaterState> {
  const read = await attemptAsync(() => stateOf({ dependencies, call: answering(call), isUpdating }));
  if (read.ok) return read.value;
  return areUpdatesMarkedOff(dependencies) ? "off" : "unknown";
}

/**
 * `call`, which THROWS when systemd gives no answer: each question asked here is answered with a word, and none is printed when the user's manager cannot be reached.
 * @param call how the service manager is asked
 */
const answering = (call: Call): Call => async (file, commandArguments) => {
  const result = await call(file, commandArguments);
  if (file === "systemctl" && result.stdout.trim() === "") throw new Error(result.stderr.trim());
  return result;
};

async function stateOf(machine: Machine): Promise<UpdaterState> {
  const { dependencies, call } = machine;
  const state = await serviceStateAsync(UPDATER, dependencies, call);
  if (state === "running") return state;
  if (hasOldUnit(UPDATER, dependencies)) return oldUnitState(machine);
  if (areUpdatesMarkedOff(dependencies)) return "off";
  return state === "stopped" && await isDisabled(UPDATER_NAMES, machine) ? "off" : state;
}

/**
 * How an auto-update with an old-named unit stands, when its new one does not run. The rename itself disables the old schedule once the new one is enabled, so a disabled old one is a person's choice only while the new one
 * is not enabled.
 * @param machine the machine, whose new unit was found not to run
 */
async function oldUnitState(machine: Machine): Promise<UpdaterState> {
  const { dependencies, isUpdating } = machine;
  if (await isRunningUnderOldName(machine)) return "running";
  if (areUpdatesMarkedOff(dependencies)) return "off";
  const newPath = unitFor(UPDATER, dependencies).path;
  const isOldOff = dependencies.exists(oldSchedulePath(newPath, dependencies)) && await isDisabled(oldUnitNames(UPDATER), machine);
  const isNewOn = dependencies.exists(newPath) && !(await isDisabled(UPDATER_NAMES, machine));
  if (isOldOff && !isNewOn) return "off";
  return isUpdating() ? "running" : "cut-short";
}

/**
 * The file that schedules the auto-update under its old name, which stands beside the one with the new name.
 * @param newPath the file with the new name
 * @param dependencies the machine
 */
function oldSchedulePath(newPath: string, dependencies: ServiceDependencies): string {
  const { timer, launchd } = oldUnitNames(UPDATER);
  return join(dirname(newPath), dependencies.platform === "darwin" ? `${launchd}.plist` : timer);
}

/**
 * Whether the old schedule still runs, or an update runs in the old service now: either finishes the rename by itself.
 * @param machine the machine that is asked
 * @param machine.dependencies its units and platform
 * @param machine.call how its service manager is asked
 */
async function isRunningUnderOldName({ dependencies, call }: Machine): Promise<boolean> {
  const { timer, systemd, launchd } = oldUnitNames(UPDATER);
  if (dependencies.platform === "darwin") {
    const { status } = await call("launchctl", ["print", `gui/${dependencies.uid}/${launchd}`]);
    return status === 0;
  }
  const answers = await Promise.all([timer, systemd].map((unit) => call("systemctl", ["--user", "is-active", unit])));
  return answers.some(({ stdout }) => ACTIVE.has(stdout.trim()));
}

async function isDisabled(names: ScheduleNames, { dependencies, call }: Machine): Promise<boolean> {
  const probe = disabledProbe(names, dependencies);
  return probe.isDisabled(await call(probe.file, probe.args));
}

/**
 * The `PATH` and `GH_CONFIG_DIR` the old unit ran with, which the new one keeps, as the update's own rename does (HEY-179).
 * @param dependencies the machine
 */
export function oldEnvironmentOf(dependencies: ServiceDependencies): Readonly<Record<string, string>> {
  const { PATH, GH_CONFIG_DIR } = oldUnitEnvironment(UPDATER, dependencies) ?? {};
  return { ...(PATH === undefined ? {} : { PATH }), ...(GH_CONFIG_DIR === undefined ? {} : { GH_CONFIG_DIR }) };
}

/**
 * Runs `atomaut start auto-update` as a child process, which registers the new timer. Answers why it failed, or null.
 * @param dependencies the node and the tool it runs with
 * @param environment what the child's environment has over this process's
 */
export async function startAutoUpdate(dependencies: Pick<ServiceDependencies, "node" | "toolRoot">, environment: Readonly<Record<string, string>> = {}): Promise<string | null> {
  const options = { timeoutMs: START_MS, env: environment };
  const { status, stdout, stderr } = await realExecAsync(dependencies.node, [join(dependencies.toolRoot, "src", "bin.ts"), "start", UPDATER], options);
  if (status === 0) return null;
  const output = (stderr === "" ? stdout : stderr).trim();
  return output === "" ? `exit ${status}` : output;
}
