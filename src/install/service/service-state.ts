// @ts-check
/** Whether each service is registered and runs, its old-named units, and whether automatic updates are off. */
import { join } from "node:path";
import { IO_NOT_DELEGATED } from "./service-memory.ts";
import { ServiceRefusal } from "./service-refusal.ts";
import { unitEnvironment, type UnitEnvironment } from "./unit-environment.ts";
import { updatesOffPath } from "../update/update-safety.ts";
import { launchdTarget, systemdUserDir, unitFor } from "./unit-files.ts";
import { SERVICE_NAMES, UPDATER, type DisabledProbe, type RunResult, type ScheduleNames, type ServiceDeps, type ServiceName, type ServiceState, type Unit } from "./service-types.ts";

/** The one call that says whether a registered service runs, and how its result is read; `not-registered` when no call is needed (A11-478: shared by the synchronous and asynchronous reads). */
type StateProbe = "not-registered" | Readonly<{ file: "launchctl" | "systemctl"; args: string[]; stateOf: (result: RunResult) => ServiceState }>;

/**
 * Whether automatic updates are off on purpose: nothing runs them, and they are marked so or registered with a timer that a person disabled. A disabled timer beside an old-named unit is an unfinished rename, not a choice.
 * @param deps the machine
 */
export function areUpdatesOff(deps: ServiceDeps): boolean {
  if (serviceState(UPDATER, deps) === "running" || isOldScheduleActive(deps)) return false;
  if (areUpdatesMarkedOff(deps)) return true;
  const unit = unitOrNull(UPDATER, deps);
  if (unit === null || !deps.exists(unit.path) || hasOldUnit(UPDATER, deps)) return false;
  const { file, args, isDisabled } = disabledProbe(UPDATER_NAMES, deps);
  return isDisabled(deps.run(file, args));
}

/**
 * Whether the auto-update still runs on its schedule under its old name.
 * @param deps the machine
 */
export function isOldScheduleActive(deps: ServiceDeps): boolean {
  if (!hasOldUnit(UPDATER, deps)) return false;
  const { timer, launchd } = oldUnitNames(UPDATER);
  if (deps.platform === "darwin") return deps.run("launchctl", ["print", `gui/${deps.uid}/${launchd}`]).status === 0;
  return deps.run("systemctl", ["--user", "is-active", timer]).stdout.trim() === "active";
}

/**
 * Whether a person's `atomaut stop auto-update` or `onboard --no-auto-update` is on record: the file that says so stands.
 * @param deps the machine
 */
export const areUpdatesMarkedOff = (deps: Pick<ServiceDeps, "env" | "home" | "exists">): boolean => deps.exists(updatesOffPath(deps.env, deps.home));

/** What schedules the auto-update, as it is named now. */
export const UPDATER_NAMES: ScheduleNames = Object.freeze({ timer: `atomaut-${UPDATER}.timer`, launchd: `io.github.atomaut.${UPDATER}` });

/** Whether `name` is registered, and if so whether it runs. A service this version or this platform cannot run is not registered.
 * @param name the service
 * @param deps the machine
 */
export function serviceState(name: ServiceName, deps: ServiceDeps): ServiceState {
  const probe = stateProbe(name, deps);
  return probe === "not-registered" ? probe : probe.stateOf(deps.run(probe.file, probe.args));
}

/** How to tell whether `name` runs. A service this version or this platform cannot run is not registered.
 * An interval job is between runs nearly always, so loaded counts as running for it.
 * @param name the service
 * @param deps the machine
 */
function stateProbe(name: ServiceName, deps: ServiceDeps): StateProbe {
  const unit = unitOrNull(name, deps);
  if (unit === null || !deps.exists(unit.path)) return "not-registered";
  if (unit.manager === "launchd") {
    return { file: "launchctl", args: ["print", launchdTarget(unit, deps)],
      stateOf: (printed) => {
        const running = printed.status === 0 && (unit.interval || /^\s*state = running\s*$/m.test(printed.stdout));
        return running ? "running" : "stopped";
      } };
  }
  return { file: "systemctl", args: ["--user", "is-active", unit.id], stateOf: (result) => (result.stdout.trim() === "active" ? "running" : "stopped") };
}

/** The unit of `name`, or null when `unitFor` refuses it over `deps`. */
function unitOrNull(name: ServiceName, deps: ServiceDeps): Unit | null {
  try {
    return unitFor(name, deps);
  } catch (err) {
    if (err instanceof ServiceRefusal) return null;
    throw err;
  }
}

/**
 * Whether `name` still has an old-named unit on this machine, so its rename is not finished.
 * @param name the service
 * @param deps the machine
 */
export const hasOldUnit = (name: ServiceName, deps: ServiceDeps): boolean => oldUnitFiles(name, deps).length > 0;

/**
 * The old-named unit files `name` has on this machine: those the service manager's directory holds. None when the service never had an
 * old-named unit here.
 * @param name the service
 * @param deps the machine
 */
export function oldUnitFiles(name: ServiceName, deps: ServiceDeps): readonly string[] {
  const old = oldUnitNames(name);
  const candidates = deps.platform === "darwin"
    ? [join(deps.home, "Library", "LaunchAgents", `${old.launchd}.plist`)]
    : [join(systemdUserDir(deps), old.systemd), join(systemdUserDir(deps), old.timer)];
  return candidates.filter((path) => deps.exists(path));
}

/**
 * The unit names each service carried before the units took the tool's name: frozen history, read by `migrateRenamedUnits` to tear the old
 * units down and by `board-log.ts` to label the journal's pre-rename history. What a service's unit is called NOW is what `unitFor` builds.
 * @param name the service
 */
export function oldUnitNames(name: ServiceName): { systemd: string; timer: string; launchd: string } {
  return { systemd: `agent-org-${name}.service`, timer: `agent-org-${name}.timer`, launchd: `io.github.agent-org.${name}` };
}

/**
 * The one call that says whether a timer or an interval job is kept from starting, and how its answer is read (HEY-280).
 * @param names the timer and the label
 * @param deps the machine
 */
export function disabledProbe(names: ScheduleNames, deps: Pick<ServiceDeps, "platform" | "uid">): DisabledProbe {
  if (deps.platform !== "darwin") return { file: "systemctl", args: ["--user", "is-enabled", names.timer], isDisabled: ({ stdout }) => stdout.trim() === "disabled" };
  const said = ["disabled", "true"].map((word) => `"${names.launchd}" => ${word}`);
  return { file: "launchctl", args: ["print-disabled", `gui/${deps.uid}`], isDisabled: ({ stdout }) => said.some((words) => stdout.includes(words)) };
}

/** {@link serviceState}, with its one `launchctl` or `systemctl` call made through `runAsync`, so a caller on the board thread holds no loop while it runs (A11-478).
 * @param name the service
 * @param deps the machine
 * @param runAsync the call, made asynchronously
 */
export async function serviceStateAsync(name: ServiceName, deps: ServiceDeps, runAsync: (file: "launchctl" | "systemctl", args: readonly string[]) => Promise<RunResult>): Promise<ServiceState> {
  const probe = stateProbe(name, deps);
  return probe === "not-registered" ? probe : probe.stateOf(await runAsync(probe.file, probe.args));
}

/**
 * The `PATH` and `GH_CONFIG_DIR` the old unit's file sets, read through `deps`: null when it cannot be read, and the migration then uses
 * the caller's environment as it is.
 * @param name the service
 * @param deps the machine
 */
export function oldUnitEnv(name: ServiceName, deps: ServiceDeps): UnitEnvironment | null {
  const old = oldUnitNames(name);
  const darwin = deps.platform === "darwin";
  const path = darwin ? join(deps.home, "Library", "LaunchAgents", `${old.launchd}.plist`) : join(systemdUserDir(deps), old.systemd);
  return unitEnvironment({ manager: darwin ? "launchd" : "systemd", path, companion: null, interval: false }, deps.read);
}

/**
 * How long `name`'s unit has been active, in ms, or null when it is not running (A11-363): the watchdog leaves an instance that is still starting alone, and one a person stopped. `uptimeMs` is how long the machine has been up,
 * which systemd's monotonic timestamp is measured against. A launchd job is not timed (its job restarts it by itself), so it reads as long active.
 * @param name the service
 * @param deps the machine
 * @param uptimeMs how long the machine has been up
 */
export function activeForMs(name: ServiceName, deps: ServiceDeps, uptimeMs: number): number | null {
  if (serviceState(name, deps) !== "running") return null;
  const unit = unitFor(name, deps);
  if (unit.manager !== "systemd") return Infinity;
  const since = Number(deps.run("systemctl", ["--user", "show", "--property=ActiveEnterTimestampMonotonic", "--value", unit.id]).stdout.trim());
  return Number.isFinite(since) && since > 0 ? Math.max(0, uptimeMs - since / 1000) : Infinity;
}

/**
 * The warning `start` and `update` print on a Linux host whose user manager is not delegated the io controller (HEY-159), or none: there `IOWeight` is written and does nothing. Read through `deps`; a manager whose
 * delegation cannot be read is not warned about, since the file's absence says nothing.
 */
export function ioWeightWarning(deps: ServiceDeps): readonly string[] {
  if (deps.platform !== "linux") return [];
  const controllers = deps.read(`/sys/fs/cgroup/user.slice/user-${deps.uid}.slice/user@${deps.uid}.service/cgroup.subtree_control`);
  return controllers === null || controllers.split(/\s+/).includes("io") ? [] : [IO_NOT_DELEGATED];
}

/**
 * Why systemd will not load `name`'s unit, or null when it loads (or the service is not registered, or runs under launchd). systemd's load state
 * says only `bad-setting`; the line it refused is `systemd-analyze verify`'s, such as `WorkingDirectory= path is not absolute`.
 * A unit systemd cannot read loads as `bad-setting` and never starts, and `systemctl is-active` says only `inactive`, so this asks for the load state.
 * @param name the service
 * @param deps the machine
 */
export function unitProblem(name: ServiceName, deps: ServiceDeps): string | null {
  const unit = unitOrNull(name, deps);
  if (unit === null) return null;
  if (unit.manager !== "systemd" || !deps.exists(unit.path)) return null;
  const state = deps.run("systemctl", ["--user", "show", "--property=LoadState", "--value", unit.id]).stdout.trim();
  if (state !== "bad-setting" && state !== "error") return null;
  const verify = deps.run("systemd-analyze", ["--user", "verify", unit.path]);
  const lines = `${verify.stderr}\n${verify.stdout}`.split("\n").map((line) => line.trim()).filter((line) => line.includes(unit.id) && line !== "");
  return `systemd reads ${unit.id} as ${state}${lines.length > 0 ? `: ${lines.join("; ")}` : ""}`;
}

/**
 * The service name a command line gives, `instance` when it gives none. REFUSES any other word.
 * @param word the word the command line gives, or none
 */
export function serviceName(word: string | undefined): ServiceName {
  if (word === undefined) return "instance";
  if ((SERVICE_NAMES as readonly string[]).includes(word)) return word as ServiceName;
  throw new ServiceRefusal(`\`${word}\` is not a service. Services: ${SERVICE_NAMES.join(", ")}`);
}
