// @ts-check
/** Writes, starts, stops and reloads each service's units, and what a start or a stop does to the exposure's serve of the page and the terminal. */
import { rmSync } from "node:fs";
import { basename, join } from "node:path";

import { hostFilePath } from "../paths.ts";
import { stageRelease } from "../terminal-holder/terminal-release.ts";
import { UPDATES_OFF_TEXT, updatesOffPath } from "../update/update-safety.ts";
import { must } from "./command-runs.ts";
import { machineName, refuseTakenPort, removeServe, servedAt } from "./exposure-serving.ts";
import type { Served } from "./exposure-serving.types.ts";
import type { LaunchdAgent, ServiceDependencies, Started, Unit, WarnLine } from "./index.types.ts";
import { bootOutOldJob, bootstrap, installLaunchd, isLoaded, isOwnUpdaterJob, keepOwnJob, launchctlMust, loadLaunchd, stopLaunchd } from "./launchd-control.ts";
import { ServiceRefusalError } from "./service-refusal.ts";
import { hasOldUnit, oldUnitFiles, oldUnitNames } from "./service-state.ts";
import { type ServiceName, UPDATER } from "./service-types.ts";
import { deleteSystemdUnits, didFreePort, freeAndRestart, installSystemd, restartUnit, startJob } from "./systemd-control.ts";
import { launchdTarget, systemdUserDirectory, unitFor } from "./unit-files.ts";
import type { UnitInstall } from "./unit-install.types.ts";

/**
 * Register a service the exposure never serves and start it, synchronously (A11-363): what `update` does for the `watchdog` on a machine that has the instance and not the watchdog.
 * {@link startService} does the same and is asynchronous only for the exposure.
 * @param name the service, which the exposure never serves
 * @param dependencies the machine
 */
export function registerService(name: Exclude<ServiceName, "ui" | "terminal">, dependencies: ServiceDependencies): void {
  installUnit(name, { unit: unitFor(name, dependencies) }, dependencies);
}

/**
 * Write the unit (and the oneshot service a timer starts), register it to start at login, and start it. herdr is STARTED, never restarted: a start leaves a running server alone, and a restart ends every worker's
 * pane and agent. An old-named unit of the same service is stopped first and deleted last, so a start on a machine that has not run the rename migration cannot leave the service registered twice.
 * The auto-update's old timer is stopped only once the new one runs, so a run that is killed between the two leaves a timer that starts the next.
 * @param name the service
 * @param install the unit to put in place, and where a warning goes
 * @param install.unit the unit
 * @param install.warn where a warning goes: stderr when it is not given
 * @param dependencies the machine
 */
export function installUnit(name: ServiceName, { unit, warn = console.error }: UnitInstall, dependencies: ServiceDependencies): void {
  prepareUnit(unit, dependencies);
  if (name !== UPDATER) stopOldUnits(name, dependencies);
  writeAndStart(name, unit, dependencies);
  if (name === UPDATER) stopOldUnits(name, dependencies);
  deleteOldUnits(name, dependencies, warn);
}

/**
 * Stops the old-named units of `name` and leaves their files. A stop that fails is a refusal: the old unit keeps running, and a second copy
 * beside it is worse than saying why.
 *
 * THE OLD AUTO-UPDATE SERVICE IS NEVER STOPPED (HEY-280): the update may be running in it, and on 2026-12-19 it killed itself that way. It is a
 * oneshot that ends by itself, and the update lock keeps a second update out. Its timer is stopped, so nothing starts it again.
 * @param name the service
 * @param dependencies the machine
 */
function stopOldUnits(name: ServiceName, dependencies: ServiceDependencies): void {
  if (oldUnitFiles(name, dependencies).length === 0) return;
  const old = oldUnitNames(name);
  if (dependencies.platform === "darwin") {
    if (!isOwnUpdaterJob(old.launchd, dependencies)) bootOutOldJob(old.launchd, dependencies);
    return;
  }
  stopSystemdUnits(name === UPDATER ? [old.timer] : [old.timer, old.systemd], dependencies);
}

/**
 * Stops the systemd units among `names` that are on disk, so a unit that is not there is left alone.
 * @param names the unit names to stop
 * @param dependencies the machine
 */
function stopSystemdUnits(names: readonly string[], dependencies: ServiceDependencies): void {
  const present = names.filter((candidate) => dependencies.exists(join(systemdUserDirectory(dependencies), candidate)));
  for (const unitName of present) {
    must(dependencies.run("systemctl", ["--user", "stop", unitName]), `systemctl --user stop ${unitName}`);
  }
}

/**
 * Deletes the old-named unit files of `name`, once the new-named unit runs. The timer goes before the service, whose file holds the environment
 * a repeated rename reads. A launchd job this process runs in keeps its plist, which is said, and is kept from loading at the next login; the next
 * update the new job runs deletes it.
 * @param name the service
 * @param dependencies the machine
 * @param warn where a job that was kept is said
 */
function deleteOldUnits(name: ServiceName, dependencies: ServiceDependencies, warn: WarnLine): void {
  const files = oldUnitFiles(name, dependencies);
  if (files.length === 0) return;
  const { launchd } = oldUnitNames(name);
  if (dependencies.platform === "linux") deleteSystemdUnits(files.toReversed(), dependencies);
  else if (isOwnUpdaterJob(launchd, dependencies)) keepOwnJob(launchd, dependencies, warn);
  else for (const path of files) rmSync(path, { force: true });
}

/** Write the files of `unit`, which runs `name`, register it with the service manager of `dependencies` and start it. */
function writeAndStart(name: ServiceName, unit: Unit, dependencies: ServiceDependencies): void {
  const previous = writeUnitFiles(unit, dependencies);
  if (unit.manager === "launchd") installLaunchd({ name, unit, deps: dependencies }, previous);
  else installSystemd(name, unit, dependencies);
}

function writeUnitFiles(unit: Unit, dependencies: ServiceDependencies): string | null {
  const previous = dependencies.read(unit.path);
  if (unit.companion !== null) dependencies.write(unit.companion.path, unit.companion.text);
  dependencies.write(unit.path, unit.text);
  return previous;
}

/** What every writer of a unit does first: REFUSES `unit` when it has nothing to run, and copies the release it names into place with `dependencies`. */
export function prepareUnit(unit: Unit, dependencies: ServiceDependencies): void {
  if (unit.unrunnable !== undefined) throw new ServiceRefusalError(unit.unrunnable);
  if (unit.release !== undefined) stageRelease(unit.release, dependencies.env, dependencies.home);
}

/**
 * Write a registered service's unit again from what is installed now, and restart it (A11-184). The terminal's unit names the `plugin_root` of herdr web ui, so a plugin that moved is run only
 * once the unit is rewritten; `restartService` alone would start the old folder again. Synchronous, as `update` is: it does not touch the exposure's entry, which is the service's port, not its process.
 * @param name the service
 * @param dependencies the machine
 */
export function reloadService(name: ServiceName, dependencies: ServiceDependencies): void {
  const unit = unitFor(name, dependencies);
  prepareUnit(unit, dependencies);
  const previous = writeUnitFiles(unit, dependencies);
  if (unit.manager === "launchd") {
    loadLaunchd({ name, unit, deps: dependencies }, previous);
  } else {
    must(dependencies.run("systemctl", ["--user", "daemon-reload"]), "systemctl --user daemon-reload");
    freeAndRestart(name, unit, dependencies);
  }
}

/**
 * Restart a registered service, so it loads the tool's `current` version again. Writes no unit: the plist names `<tool>/current`, which an update does not change. On launchd a service that
 * is registered but not loaded is bootstrapped, and one that is not registered is refused.
 * @param name the service
 * @param dependencies the machine
 */
export function restartService(name: ServiceName, dependencies: ServiceDependencies): void {
  const unit = unitFor(name, dependencies);
  if (unit.manager === "launchd") {
    const agent = { name, unit, deps: dependencies };
    if (isLoaded(agent)) launchctlMust(agent, "restart", ["kickstart", "-k", launchdTarget(unit, dependencies)]);
    else if (dependencies.exists(unit.path)) bootstrap(agent);
    else throw new ServiceRefusalError(`the ${name} service is not registered. \`atomaut start ${name}\` registers and starts it.`);
  } else freeAndRestart(name, unit, dependencies);
}

/** Restarts the terminal on `dependencies` only when an older copy that held its port was just ended (HEY-296). REFUSES as `restartService` does. */
export function restartFreedTerminal(dependencies: ServiceDependencies): void {
  const unit = unitFor("terminal", dependencies);
  if (didFreePort("terminal", unit, dependencies)) restartUnit(unit.id, dependencies);
}

/**
 * Run the auto-update job now, rather than at its next timer (A11-169): a draining update applies the moment the last run has been stopped. Systemd starts the oneshot service the timer
 * starts, and launchd kickstarts the interval job. Throws a {@link ServiceRefusalError} when the manager refuses.
 * @param dependencies the machine
 */
export function runAutoUpdateNow(dependencies: ServiceDependencies): void {
  const unit = unitFor("auto-update", dependencies);
  if (unit.manager === "launchd") launchctlMust({ name: "auto-update", unit, deps: dependencies }, "restart", ["kickstart", launchdTarget(unit, dependencies)]);
  else startJob(unit.companion?.path ? basename(unit.companion.path) : unit.id, dependencies);
}

/**
 * Stop the service and keep it from starting at login. The unit file stays, so `start` and `doctor` still find it. A page or terminal that
 * the exposure serves then loses its own entry, and nothing else. An auto-update is also marked as off on purpose, and one that is not registered is not refused (HEY-280).
 * @param name the service
 * @param dependencies the machine
 */
export async function stopService(name: ServiceName, dependencies: ServiceDependencies): Promise<void> {
  const unit = unitFor(name, dependencies);
  const isRegistered = dependencies.exists(unit.path);
  if (!isRegistered && name !== UPDATER) throw new ServiceRefusalError(`the ${name} service is not registered. \`atomaut start ${name}\` registers and starts it.`);
  if (isRegistered) stopUnit({ name, unit, deps: dependencies });
  if (name === UPDATER) turnUpdatesOff(dependencies);
  const served = await servedAt(name, dependencies);
  if (served !== null) removeServe(served);
}

/**
 * Boots out a launchd job that is loaded and keeps it from starting at login, synchronously, as `update` is (HEY-374). Answers whether there was one to unload. The plist stays.
 * @param name the service
 * @param dependencies the machine
 */
export function didUnloadLaunchdService(name: ServiceName, dependencies: ServiceDependencies): boolean {
  const agent: LaunchdAgent = { name, unit: unitFor(name, dependencies), deps: dependencies };
  if (!isLoaded(agent)) return false;
  stopLaunchd(agent);
  return true;
}

/**
 * Stops a registered unit and keeps it from starting at login.
 * @param agent the service, its unit and the machine
 */
function stopUnit(agent: LaunchdAgent): void {
  const { unit, deps: dependencies } = agent;
  if (unit.manager === "launchd") stopLaunchd(agent);
  else must(dependencies.run("systemctl", ["--user", "disable", "--now", unit.id]), `systemctl --user disable --now ${unit.id}`);
}

/**
 * Stops an auto-update that is still scheduled under its old name, so that none is left running, and records that updates are off on purpose. The old unit files stay, for `atomaut start auto-update` to remove.
 * @param dependencies the machine
 */
function turnUpdatesOff(dependencies: ServiceDependencies): void {
  const { timer, launchd } = oldUnitNames(UPDATER);
  if (dependencies.platform === "darwin" && hasOldUnit(UPDATER, dependencies)) {
    bootOutOldJob(launchd, dependencies);
    must(dependencies.run("launchctl", ["disable", `gui/${dependencies.uid}/${launchd}`]), `launchctl disable gui/${dependencies.uid}/${launchd}`);
  }
  if (dependencies.exists(join(systemdUserDirectory(dependencies), timer))) must(dependencies.run("systemctl", ["--user", "disable", "--now", timer]), `systemctl --user disable --now ${timer}`);
  dependencies.write(updatesOffPath(dependencies.env, dependencies.home), UPDATES_OFF_TEXT);
}

/**
 * Write the unit, register it to start at login, and start it. Starting a service that runs already leaves it running. A page or terminal that
 * the exposure serves is checked first (nothing starts on a refusal), then started, then given its entry. An auto-update that starts is no longer marked as off.
 * The address it returns is the origin that names the served port, as a browser is given it, else the exposure's first origin.
 * @param name the service
 * @param dependencies the machine
 */
export async function startService(name: ServiceName, dependencies: ServiceDependencies): Promise<Started> {
  const unit = unitFor(name, dependencies);
  requireHostFile(dependencies);
  const served = await servedAt(name, dependencies);
  const dns = served === null ? null : await machineName(served);
  if (served !== null) refuseTakenPort(served);
  installUnit(name, { unit }, dependencies);
  if (name === UPDATER) rmSync(updatesOffPath(dependencies.env, dependencies.home), { force: true });
  if (served === null || dns === null) return { ...unit, address: null };
  serveStarted(name, served);
  return { ...unit, address: servedAddress(served, dns) };
}

function requireHostFile(dependencies: ServiceDependencies): void {
  const hostFile = hostFilePath(dependencies.env, dependencies.home, dependencies.read);
  if (!dependencies.exists(hostFile)) throw new ServiceRefusalError(`there is no host file at ${hostFile}. Run \`atomaut onboard\` first.`);
}

function serveStarted(name: ServiceName, served: Served): void {
  const result = served.exposure.serve(served.port, served.local);
  if (result.status !== 0) throw new ServiceRefusalError(`the ${name} service started on 127.0.0.1, but the exposure does not reach it: ${result.refusal ?? result.stderr}`, "out-of-reach");
}

function servedAddress(served: Served, dns: string): string {
  const origins = served.exposure.origins({ name: dns, port: served.port });
  return `${origins.find((origin) => origin.endsWith(`:${served.port}`)) ?? origins[0]}/`;
}
