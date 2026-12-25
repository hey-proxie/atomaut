/**
 * module: how the board reads this machine's auto-update (HEY-280), and starts it again after a rename that was cut short
 *
 * NO CALL HERE IS SYNCHRONOUS: it runs on the board's thread. A service manager that gives no answer makes the state `unknown`, because a failed read is not a missing timer.
 */
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { areUpdatesMarkedOff, defaultServiceDependencies, disabledProbe, hasOldUnit, oldUnitEnvironment, oldUnitNames, type RunResult, type ScheduleNames, type ServiceDeps, serviceStateAsync, unitFor, UPDATER, UPDATER_NAMES } from "../../install/service.ts";
import { isUpdateRunning } from "../../install/tool-copy/tool-install.ts";
import { toolDirectory } from "../../install/tool-copy/tool-versions.ts";
import { readUpdateStatus, updateStatusPath } from "../../install/update/update-safety.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { realExecAsync } from "../../plugins/real-seams.ts";
import { stateCall } from "../board-routes/host-route.ts";
import type { StatusFile } from "../../install/update/update-safety.types.ts";

/**
 * How the auto-update stands: it runs (under its old name too, or an update is at work on an unfinished rename), a person turned it off, a rename was cut short and left nothing that runs, it is not registered, it is registered
 * and stopped though nobody disabled it, or its state could not be read.
 */
export type UpdaterState = "running" | "off" | "cut-short" | "not-registered" | "stopped" | "unknown";

/** What the watch works through: when the instance started (ms), how the auto-update stands, its status file, and its start, which answers why it failed, or null. */
export type AutoUpdateSeams = Readonly<{ startedAt: number; state: () => Promise<UpdaterState>; status: () => StatusFile; start: () => Promise<string | null> }>;

/** A call to the service manager that holds no thread. */
type Call = (file: "launchctl" | "systemctl", args: readonly string[]) => Promise<RunResult>;

/** The machine, how its service manager is asked, and whether an update holds its lock now. */
type Machine = Readonly<{ deps: ServiceDeps; call: Call; isUpdating: () => boolean }>;

/** The longest `atomaut start auto-update` may take. */
const START_MS = 60_000;
const MS_PER_SECOND = 1000;

/** What `is-active` says of a timer that runs, and of a oneshot service while its program does. */
const ACTIVE: readonly string[] = ["active", "activating"];

/** This machine's auto-update. */
export function liveAutoUpdateSeams(): AutoUpdateSeams {
  const deps = defaultServiceDependencies();
  return {
    startedAt: Date.now() - process.uptime() * MS_PER_SECOND,
    state: () => updaterState(deps, stateCall),
    status: () => readUpdateStatus(updateStatusPath(process.env, homedir())),
    start: () => startAutoUpdate(deps, oldEnvironmentOf(deps)),
  };
}

/**
 * How the auto-update of a machine stands.
 * @param deps the machine
 * @param call how its service manager is asked
 * @param isUpdating whether an update holds the machine's lock now
 */
export async function updaterState(deps: ServiceDeps, call: Call, isUpdating = (): boolean => isUpdateRunning(toolDirectory(deps.env, deps.home), deps.read)): Promise<UpdaterState> {
  const read = await attemptAsync(() => stateOf({ deps, call: answering(call), isUpdating }));
  if (read.ok) return read.value;
  return areUpdatesMarkedOff(deps) ? "off" : "unknown";
}

/**
 * `call`, which THROWS when systemd gives no answer: each question asked here is answered with a word, and none is printed when the user's manager cannot be reached.
 * @param call how the service manager is asked
 */
const answering = (call: Call): Call => async (file, args) => {
  const result = await call(file, args);
  if (file === "systemctl" && result.stdout.trim() === "") throw new Error(result.stderr.trim());
  return result;
};

async function stateOf(machine: Machine): Promise<UpdaterState> {
  const { deps, call } = machine;
  const state = await serviceStateAsync(UPDATER, deps, call);
  if (state === "running") return state;
  if (hasOldUnit(UPDATER, deps)) return oldUnitState(machine);
  if (areUpdatesMarkedOff(deps)) return "off";
  return state === "stopped" && await isDisabled(UPDATER_NAMES, machine) ? "off" : state;
}

/**
 * How an auto-update with an old-named unit stands, when its new one does not run. The rename itself disables the old schedule once the new one is enabled, so a disabled old one is a person's choice only while the new one
 * is not enabled.
 * @param machine the machine, whose new unit was found not to run
 */
async function oldUnitState(machine: Machine): Promise<UpdaterState> {
  const { deps, isUpdating } = machine;
  if (await runsUnderOldName(machine)) return "running";
  if (areUpdatesMarkedOff(deps)) return "off";
  const newPath = unitFor(UPDATER, deps).path;
  const isOldOff = deps.exists(oldSchedulePath(newPath, deps)) && await isDisabled(oldUnitNames(UPDATER), machine);
  const isNewOn = deps.exists(newPath) && !(await isDisabled(UPDATER_NAMES, machine));
  if (isOldOff && !isNewOn) return "off";
  return isUpdating() ? "running" : "cut-short";
}

/**
 * The file that schedules the auto-update under its old name, which stands beside the one with the new name.
 * @param newPath the file with the new name
 * @param deps the machine
 */
function oldSchedulePath(newPath: string, deps: ServiceDeps): string {
  const { timer, launchd } = oldUnitNames(UPDATER);
  return join(dirname(newPath), deps.platform === "darwin" ? `${launchd}.plist` : timer);
}

/**
 * Whether the old schedule still runs, or an update runs in the old service now: either finishes the rename by itself.
 * @param machine the machine that is asked
 * @param machine.deps its units and platform
 * @param machine.call how its service manager is asked
 */
async function runsUnderOldName({ deps, call }: Machine): Promise<boolean> {
  const { timer, systemd, launchd } = oldUnitNames(UPDATER);
  if (deps.platform === "darwin") return (await call("launchctl", ["print", `gui/${deps.uid}/${launchd}`])).status === 0;
  const answers = await Promise.all([timer, systemd].map((unit) => call("systemctl", ["--user", "is-active", unit])));
  return answers.some(({ stdout }) => ACTIVE.includes(stdout.trim()));
}

async function isDisabled(names: ScheduleNames, { deps, call }: Machine): Promise<boolean> {
  const probe = disabledProbe(names, deps);
  return probe.isDisabled(await call(probe.file, probe.args));
}

/**
 * The `PATH` and `GH_CONFIG_DIR` the old unit ran with, which the new one keeps, as the update's own rename does (HEY-179).
 * @param deps the machine
 */
export function oldEnvironmentOf(deps: ServiceDeps): Readonly<Record<string, string>> {
  const { PATH, GH_CONFIG_DIR } = oldUnitEnvironment(UPDATER, deps) ?? {};
  return { ...(PATH === undefined ? {} : { PATH }), ...(GH_CONFIG_DIR === undefined ? {} : { GH_CONFIG_DIR }) };
}

/**
 * Runs `atomaut start auto-update` as a child process, which registers the new timer. Answers why it failed, or null.
 * @param deps the node and the tool it runs with
 * @param env what the child's environment has over this process's
 */
export async function startAutoUpdate(deps: Pick<ServiceDeps, "node" | "toolRoot">, env: Readonly<Record<string, string>> = {}): Promise<string | null> {
  const { status, stdout, stderr } = await realExecAsync(deps.node, [join(deps.toolRoot, "src", "bin.ts"), "start", UPDATER], { timeoutMs: START_MS, env });
  if (status === 0) return null;
  return (stderr || stdout).trim() || `exit ${status}`;
}
