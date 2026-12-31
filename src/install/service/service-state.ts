// @ts-check
/** Whether each service is registered and runs, its old-named units, and whether automatic updates are off. */
import { join } from "node:path";

import { updatesOffPath } from "../update/update-safety.ts";
import type { DisabledProbe, ScheduleNames, ServiceDependencies, ServiceState, Unit } from "./index.types.ts";
import { IO_NOT_DELEGATED } from "./service-memory.ts";
import { ServiceRefusalError } from "./service-refusal.ts";
import type { AsyncRun, OldUnitNames, StateProbe } from "./service-state.types.ts";
import { SERVICE_NAMES, type ServiceName, UPDATER } from "./service-types.ts";
import { unitEnvironment } from "./unit-environment.ts";
import type { UnitEnvironment } from "./unit-environment.types.ts";
import { launchdTarget, systemdUserDirectory, unitFor } from "./unit-files.ts";

/**
 * Whether automatic updates are off on purpose: nothing runs them, and they are marked so or registered with a timer that a person disabled. A disabled timer beside an old-named unit is an unfinished rename, not a choice.
 * @param dependencies the machine
 */
export function areUpdatesOff(dependencies: ServiceDependencies): boolean {
  if (serviceState(UPDATER, dependencies) === "running" || isOldScheduleActive(dependencies)) return false;
  if (areUpdatesMarkedOff(dependencies)) return true;
  const unit = unitOrNull(UPDATER, dependencies);
  if (unit === null || !dependencies.exists(unit.path) || hasOldUnit(UPDATER, dependencies)) return false;
  const { file, args, isDisabled } = disabledProbe(UPDATER_NAMES, dependencies);
  return isDisabled(dependencies.run(file, args));
}

/**
 * Whether the auto-update still runs on its schedule under its old name.
 * @param dependencies the machine
 */
export function isOldScheduleActive(dependencies: ServiceDependencies): boolean {
  if (!hasOldUnit(UPDATER, dependencies)) return false;
  const { timer, launchd } = oldUnitNames(UPDATER);
  if (dependencies.platform === "darwin") return dependencies.run("launchctl", ["print", `gui/${dependencies.uid}/${launchd}`]).status === 0;
  return dependencies.run("systemctl", ["--user", "is-active", timer]).stdout.trim() === "active";
}

/**
 * Whether a person's `atomaut stop auto-update` or `onboard --no-auto-update` is on record: the file that says so stands.
 * @param dependencies the machine
 */
export const areUpdatesMarkedOff = (dependencies: Pick<ServiceDependencies, "env" | "home" | "exists">): boolean => dependencies.exists(updatesOffPath(dependencies.env, dependencies.home));

/** What schedules the auto-update, as it is named now. */
export const UPDATER_NAMES: ScheduleNames = Object.freeze({ timer: `atomaut-${UPDATER}.timer`, launchd: `io.github.atomaut.${UPDATER}` });

/** Whether `name` is registered, and if so whether it runs. A service this version or this platform cannot run is not registered.
 * @param name the service
 * @param dependencies the machine
 */
export function serviceState(name: ServiceName, dependencies: ServiceDependencies): ServiceState {
  const probe = stateProbe(name, dependencies);
  return probe === "not-registered" ? probe : probe.stateOf(dependencies.run(probe.file, probe.args));
}

/** How to tell whether `name` runs. A service this version or this platform cannot run is not registered.
 * An interval job is between runs nearly always, so loaded counts as running for it.
 * @param name the service
 * @param dependencies the machine
 */
function stateProbe(name: ServiceName, dependencies: ServiceDependencies): StateProbe {
  const unit = unitOrNull(name, dependencies);
  if (unit === null || !dependencies.exists(unit.path)) return "not-registered";
  if (unit.manager === "launchd") {
    return { file: "launchctl", args: ["print", launchdTarget(unit, dependencies)],
      stateOf: (printed) => {
        const running = printed.status === 0 && (unit.interval || /^\s*state = running\s*$/m.test(printed.stdout));
        return running ? "running" : "stopped";
      } };
  }
  return { file: "systemctl", args: ["--user", "is-active", unit.id], stateOf: (result) => (result.stdout.trim() === "active" ? "running" : "stopped") };
}

/**
 * The unit of `name`, or null when `unitFor` refuses it over `dependencies`.
 * @param name the service
 * @param dependencies the machine
 */
function unitOrNull(name: ServiceName, dependencies: ServiceDependencies): Unit | null {
  try {
    return unitFor(name, dependencies);
  } catch (error) {
    if (error instanceof ServiceRefusalError) return null;
    throw error;
  }
}

/**
 * Whether `name` still has an old-named unit on this machine, so its rename is not finished.
 * @param name the service
 * @param dependencies the machine
 */
export const hasOldUnit = (name: ServiceName, dependencies: ServiceDependencies): boolean => oldUnitFiles(name, dependencies).length > 0;

/**
 * The old-named unit files `name` has on this machine: those the service manager's directory holds. None when the service never had an
 * old-named unit here.
 * @param name the service
 * @param dependencies the machine
 */
export function oldUnitFiles(name: ServiceName, dependencies: ServiceDependencies): readonly string[] {
  const old = oldUnitNames(name);
  const candidates = dependencies.platform === "darwin"
    ? [join(dependencies.home, "Library", "LaunchAgents", `${old.launchd}.plist`)]
    : [join(systemdUserDirectory(dependencies), old.systemd), join(systemdUserDirectory(dependencies), old.timer)];
  return candidates.filter((path) => dependencies.exists(path));
}

/**
 * The unit names each service carried before the units took the tool's name: frozen history, read by `migrateRenamedUnits` to tear the old
 * units down and by `board-log.ts` to label the journal's pre-rename history. What a service's unit is called NOW is what `unitFor` builds.
 * @param name the service
 */
export function oldUnitNames(name: ServiceName): OldUnitNames {
  return { systemd: `agent-org-${name}.service`, timer: `agent-org-${name}.timer`, launchd: `io.github.agent-org.${name}` };
}

/**
 * The one call that says whether a timer or an interval job is kept from starting, and how its answer is read (HEY-280).
 * @param names the timer and the label
 * @param dependencies the machine
 */
export function disabledProbe(names: ScheduleNames, dependencies: Pick<ServiceDependencies, "platform" | "uid">): DisabledProbe {
  if (dependencies.platform !== "darwin") return { file: "systemctl", args: ["--user", "is-enabled", names.timer], isDisabled: ({ stdout }) => stdout.trim() === "disabled" };
  const said = ["disabled", "true"].map((word) => `"${names.launchd}" => ${word}`);
  return { file: "launchctl", args: ["print-disabled", `gui/${dependencies.uid}`], isDisabled: ({ stdout }) => said.some((words) => stdout.includes(words)) };
}

/** {@link serviceState}, with its one `launchctl` or `systemctl` call made through `runAsync`, so a caller on the board thread holds no loop while it runs (A11-478).
 * @param name the service
 * @param dependencies the machine
 * @param runAsync the call, made asynchronously
 */
export async function serviceStateAsync(name: ServiceName, dependencies: ServiceDependencies, runAsync: AsyncRun): Promise<ServiceState> {
  const probe = stateProbe(name, dependencies);
  return probe === "not-registered" ? probe : probe.stateOf(await runAsync(probe.file, probe.args));
}

/**
 * The `PATH` and `GH_CONFIG_DIR` the old unit's file sets, read through `dependencies`: null when it cannot be read, and the migration then uses
 * the caller's environment as it is.
 * @param name the service
 * @param dependencies the machine
 */
export function oldUnitEnvironment(name: ServiceName, dependencies: ServiceDependencies): UnitEnvironment | null {
  const old = oldUnitNames(name);
  const isDarwin = dependencies.platform === "darwin";
  const path = isDarwin ? join(dependencies.home, "Library", "LaunchAgents", `${old.launchd}.plist`) : join(systemdUserDirectory(dependencies), old.systemd);
  return unitEnvironment({ manager: isDarwin ? "launchd" : "systemd", path, companion: null, interval: false }, dependencies.read);
}

/**
 * How long `name`'s unit has been active, in ms, or null when it is not running (A11-363): the watchdog leaves an instance that is still starting alone, and one a person stopped. `uptimeMs` is how long the machine has been up,
 * which systemd's monotonic timestamp is measured against. A launchd job is not timed (its job restarts it by itself), so it reads as long active.
 * @param name the service
 * @param dependencies the machine
 * @param uptimeMs how long the machine has been up
 */
export function activeForMs(name: ServiceName, dependencies: ServiceDependencies, uptimeMs: number): number | null {
  if (serviceState(name, dependencies) !== "running") return null;
  const unit = unitFor(name, dependencies);
  if (unit.manager !== "systemd") return Infinity;
  const since = Number(dependencies.run("systemctl", ["--user", "show", "--property=ActiveEnterTimestampMonotonic", "--value", unit.id]).stdout.trim());
  return Number.isFinite(since) && since > 0 ? Math.max(0, uptimeMs - since / 1000) : Infinity;
}

/**
 * The warning `start` and `update` print on a Linux host whose user manager is not delegated the io controller (HEY-159), or none: there `IOWeight` is written and does nothing. Read through `dependencies`; a manager whose
 * delegation cannot be read is not warned about, since the file's absence says nothing.
 * @param dependencies the machine
 */
export function ioWeightWarning(dependencies: ServiceDependencies): readonly string[] {
  if (dependencies.platform !== "linux") return [];
  const controllers = dependencies.read(`/sys/fs/cgroup/user.slice/user-${dependencies.uid}.slice/user@${dependencies.uid}.service/cgroup.subtree_control`);
  return controllers === null || controllers.split(/\s+/).includes("io") ? [] : [IO_NOT_DELEGATED];
}

/**
 * Why systemd will not load `name`'s unit, or null when it loads (or the service is not registered, or runs under launchd). systemd's load state
 * says only `bad-setting`; the line it refused is `systemd-analyze verify`'s, such as `WorkingDirectory= path is not absolute`.
 * A unit systemd cannot read loads as `bad-setting` and never starts, and `systemctl is-active` says only `inactive`, so this asks for the load state.
 * @param name the service
 * @param dependencies the machine
 */
export function unitProblem(name: ServiceName, dependencies: ServiceDependencies): string | null {
  const unit = unitOrNull(name, dependencies);
  if ((unit === null) || unit.manager !== "systemd" || !dependencies.exists(unit.path)) return null;
  const state = dependencies.run("systemctl", ["--user", "show", "--property=LoadState", "--value", unit.id]).stdout.trim();
  if (state !== "bad-setting" && state !== "error") return null;
  const verify = dependencies.run("systemd-analyze", ["--user", "verify", unit.path]);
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
  throw new ServiceRefusalError(`\`${word}\` is not a service. Services: ${SERVICE_NAMES.join(", ")}`);
}
