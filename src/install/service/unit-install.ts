// @ts-check
/** Writes, starts, stops and reloads each service's units, and what a start or a stop does to the exposure's serve of the page and the terminal. */
import { rmSync } from "node:fs";
import { basename, join } from "node:path";
import { hostFilePath } from "../paths.ts";
import { ServiceRefusal } from "./service-refusal.ts";
import { stageRelease } from "../terminal-holder/terminal-release.ts";
import { UPDATES_OFF_TEXT, updatesOffPath } from "../update/update-safety.ts";
import { must } from "./command-runs.ts";
import { machineName, refuseTakenPort, removeServe, servedAt, TailnetRefusal } from "./exposure-serving.ts";
import type { Served } from "./exposure-serving.types.ts";
import { bootOutOldJob, bootstrap, installLaunchd, isLoaded, isOwnUpdaterJob, keepOwnJob, launchctlMust, loadLaunchd, stopLaunchd } from "./launchd-control.ts";
import { hasOldUnit, oldUnitFiles, oldUnitNames } from "./service-state.ts";
import { deleteSystemdUnits, freeAndRestart, freePort, installSystemd, restartUnit, startJob } from "./systemd-control.ts";
import { launchdTarget, systemdUserDir, unitFor } from "./unit-files.ts";
import { UPDATER, type LaunchdAgent, type ServiceDeps, type ServiceName, type Started, type Unit } from "./service-types.ts";

/**
 * Register a service the exposure never serves and start it, synchronously (A11-363): what `update` does for the `watchdog` on a machine that has the instance and not the watchdog.
 * {@link startService} does the same and is asynchronous only for the exposure.
 * @param name the service, which the exposure never serves
 * @param deps the machine
 */
export function registerService(name: Exclude<ServiceName, "ui" | "terminal">, deps: ServiceDeps): void {
  installUnit(name, { unit: unitFor(name, deps) }, deps);
}

/**
 * Write the unit (and the oneshot service a timer starts), register it to start at login, and start it. herdr is STARTED, never restarted: a start leaves a running server alone, and a restart ends every worker's
 * pane and agent. An old-named unit of the same service is stopped first and deleted last, so a start on a machine that has not run the rename migration cannot leave the service registered twice.
 * The auto-update's old timer is stopped only once the new one runs, so a run that is killed between the two leaves a timer that starts the next.
 * @param name the service
 * @param install the unit to put in place, and where a warning goes
 * @param install.unit the unit
 * @param install.warn where a warning goes: stderr when it is not given
 * @param deps the machine
 */
export function installUnit(name: ServiceName, { unit, warn = console.error }: { unit: Unit; warn?: (line: string) => void }, deps: ServiceDeps): void {
  prepareUnit(unit, deps);
  if (name !== UPDATER) stopOldUnits(name, deps);
  writeAndStart(name, unit, deps);
  if (name === UPDATER) stopOldUnits(name, deps);
  deleteOldUnits(name, deps, warn);
}

/**
 * Stops the old-named units of `name` and leaves their files. A stop that fails is a refusal: the old unit keeps running, and a second copy
 * beside it is worse than saying why.
 *
 * THE OLD AUTO-UPDATE SERVICE IS NEVER STOPPED (HEY-280): the update may be running in it, and on 2026-12-19 it killed itself that way. It is a
 * oneshot that ends by itself, and the update lock keeps a second update out. Its timer is stopped, so nothing starts it again.
 * @param name the service
 * @param deps the machine
 */
function stopOldUnits(name: ServiceName, deps: ServiceDeps): void {
  if (oldUnitFiles(name, deps).length === 0) return;
  const old = oldUnitNames(name);
  if (deps.platform === "darwin") {
    if (!isOwnUpdaterJob(old.launchd, deps)) bootOutOldJob(old.launchd, deps);
    return;
  }
  const stopped = name === UPDATER ? [old.timer] : [old.timer, old.systemd];
  for (const unitName of stopped.filter((candidate) => deps.exists(join(systemdUserDir(deps), candidate)))) {
    must(deps.run("systemctl", ["--user", "stop", unitName]), `systemctl --user stop ${unitName}`);
  }
}

/**
 * Deletes the old-named unit files of `name`, once the new-named unit runs. The timer goes before the service, whose file holds the environment
 * a repeated rename reads. A launchd job this process runs in keeps its plist, which is said, and is kept from loading at the next login; the next
 * update the new job runs deletes it.
 * @param name the service
 * @param deps the machine
 * @param warn where a job that was kept is said
 */
function deleteOldUnits(name: ServiceName, deps: ServiceDeps, warn: (line: string) => void): void {
  const files = oldUnitFiles(name, deps);
  if (files.length === 0) return;
  const { launchd } = oldUnitNames(name);
  if (deps.platform === "linux") deleteSystemdUnits(files.toReversed(), deps);
  else if (isOwnUpdaterJob(launchd, deps)) keepOwnJob(launchd, deps, warn);
  else files.forEach((path) => rmSync(path, { force: true }));
}

/** Write the files of `unit`, which runs `name`, register it with the service manager of `deps` and start it. */
function writeAndStart(name: ServiceName, unit: Unit, deps: ServiceDeps): void {
  const previous = writeUnitFiles(unit, deps);
  if (unit.manager === "launchd") installLaunchd({ name, unit, deps }, previous);
  else installSystemd(name, unit, deps);
}

function writeUnitFiles(unit: Unit, deps: ServiceDeps): string | null {
  const previous = deps.read(unit.path);
  if (unit.companion !== null) deps.write(unit.companion.path, unit.companion.text);
  deps.write(unit.path, unit.text);
  return previous;
}

/** What every writer of a unit does first: REFUSES `unit` when it has nothing to run, and copies the release it names into place with `deps`. */
export function prepareUnit(unit: Unit, deps: ServiceDeps): void {
  if (unit.unrunnable !== undefined) throw new ServiceRefusal(unit.unrunnable);
  if (unit.release !== undefined) stageRelease(unit.release, deps.env, deps.home);
}

/**
 * Write a registered service's unit again from what is installed now, and restart it (A11-184). The terminal's unit names the `plugin_root` of herdr web ui, so a plugin that moved is run only
 * once the unit is rewritten; `restartService` alone would start the old folder again. Synchronous, as `update` is: it does not touch the exposure's entry, which is the service's port, not its process.
 * @param name the service
 * @param deps the machine
 */
export function reloadService(name: ServiceName, deps: ServiceDeps): void {
  const unit = unitFor(name, deps);
  prepareUnit(unit, deps);
  const previous = writeUnitFiles(unit, deps);
  if (unit.manager === "launchd") {
    loadLaunchd({ name, unit, deps }, previous);
  } else {
    must(deps.run("systemctl", ["--user", "daemon-reload"]), "systemctl --user daemon-reload");
    freeAndRestart(name, unit, deps);
  }
}

/**
 * Restart a registered service, so it loads the tool's `current` version again. Writes no unit: the plist names `<tool>/current`, which an update does not change. On launchd a service that
 * is registered but not loaded is bootstrapped, and one that is not registered is refused.
 * @param name the service
 * @param deps the machine
 */
export function restartService(name: ServiceName, deps: ServiceDeps): void {
  const unit = unitFor(name, deps);
  if (unit.manager === "launchd") {
    const agent = { name, unit, deps };
    if (isLoaded(agent)) launchctlMust(agent, "restart", ["kickstart", "-k", launchdTarget(unit, deps)]);
    else if (deps.exists(unit.path)) bootstrap(agent);
    else throw new ServiceRefusal(`the ${name} service is not registered. \`atomaut start ${name}\` registers and starts it.`);
  } else freeAndRestart(name, unit, deps);
}

/** Restarts the terminal on `deps` only when an older copy that held its port was just ended (HEY-296). REFUSES as `restartService` does. */
export function restartFreedTerminal(deps: ServiceDeps): void {
  const unit = unitFor("terminal", deps);
  if (freePort("terminal", unit, deps)) restartUnit(unit.id, deps);
}

/**
 * Run the auto-update job now, rather than at its next timer (A11-169): a draining update applies the moment the last run has been stopped. Systemd starts the oneshot service the timer
 * starts, and launchd kickstarts the interval job. Throws a {@link ServiceRefusal} when the manager refuses.
 * @param deps the machine
 */
export function runAutoUpdateNow(deps: ServiceDeps): void {
  const unit = unitFor("auto-update", deps);
  if (unit.manager === "launchd") launchctlMust({ name: "auto-update", unit, deps }, "restart", ["kickstart", launchdTarget(unit, deps)]);
  else startJob(unit.companion?.path ? basename(unit.companion.path) : unit.id, deps);
}

/**
 * Stop the service and keep it from starting at login. The unit file stays, so `start` and `doctor` still find it. A page or terminal that
 * the exposure serves then loses its own entry, and nothing else. An auto-update is also marked as off on purpose, and one that is not registered is not refused (HEY-280).
 * @param name the service
 * @param deps the machine
 */
export async function stopService(name: ServiceName, deps: ServiceDeps): Promise<void> {
  const unit = unitFor(name, deps);
  const isRegistered = deps.exists(unit.path);
  if (!isRegistered && name !== UPDATER) throw new ServiceRefusal(`the ${name} service is not registered. \`atomaut start ${name}\` registers and starts it.`);
  if (isRegistered) stopUnit({ name, unit, deps });
  if (name === UPDATER) turnUpdatesOff(deps);
  const served = await servedAt(name, deps);
  if (served !== null) removeServe(served);
}

/**
 * Boots out a launchd job that is loaded and keeps it from starting at login, synchronously, as `update` is (HEY-374). Answers whether there was one to unload. The plist stays.
 * @param name the service
 * @param deps the machine
 */
export function unloadLaunchdService(name: ServiceName, deps: ServiceDeps): boolean {
  const agent: LaunchdAgent = { name, unit: unitFor(name, deps), deps };
  if (!isLoaded(agent)) return false;
  stopLaunchd(agent);
  return true;
}

/**
 * Stops a registered unit and keeps it from starting at login.
 * @param agent the service, its unit and the machine
 */
function stopUnit(agent: LaunchdAgent): void {
  const { unit, deps } = agent;
  if (unit.manager === "launchd") stopLaunchd(agent);
  else must(deps.run("systemctl", ["--user", "disable", "--now", unit.id]), `systemctl --user disable --now ${unit.id}`);
}

/**
 * Stops an auto-update that is still scheduled under its old name, so that none is left running, and records that updates are off on purpose. The old unit files stay, for `atomaut start auto-update` to remove.
 * @param deps the machine
 */
function turnUpdatesOff(deps: ServiceDeps): void {
  const { timer, launchd } = oldUnitNames(UPDATER);
  if (deps.platform === "darwin" && hasOldUnit(UPDATER, deps)) {
    bootOutOldJob(launchd, deps);
    must(deps.run("launchctl", ["disable", `gui/${deps.uid}/${launchd}`]), `launchctl disable gui/${deps.uid}/${launchd}`);
  }
  if (deps.exists(join(systemdUserDir(deps), timer))) must(deps.run("systemctl", ["--user", "disable", "--now", timer]), `systemctl --user disable --now ${timer}`);
  deps.write(updatesOffPath(deps.env, deps.home), UPDATES_OFF_TEXT);
}

/**
 * Write the unit, register it to start at login, and start it. Starting a service that runs already leaves it running. A page or terminal that
 * the exposure serves is checked first (nothing starts on a refusal), then started, then given its entry. An auto-update that starts is no longer marked as off.
 * The address it returns is the origin that names the served port, as a browser is given it, else the exposure's first origin.
 * @param name the service
 * @param deps the machine
 */
export async function startService(name: ServiceName, deps: ServiceDeps): Promise<Started> {
  const unit = unitFor(name, deps);
  requireHostFile(deps);
  const served = await servedAt(name, deps);
  const dns = served === null ? null : await machineName(served);
  if (served !== null) refuseTakenPort(served);
  installUnit(name, { unit }, deps);
  if (name === UPDATER) rmSync(updatesOffPath(deps.env, deps.home), { force: true });
  if (served === null || dns === null) return { ...unit, address: null };
  serveStarted(name, served);
  return { ...unit, address: servedAddress(served, dns) };
}

function requireHostFile(deps: ServiceDeps): void {
  const hostFile = hostFilePath(deps.env, deps.home, deps.read);
  if (!deps.exists(hostFile)) throw new ServiceRefusal(`there is no host file at ${hostFile}. Run \`atomaut onboard\` first.`);
}

function serveStarted(name: ServiceName, served: Served): void {
  const result = served.exposure.serve(served.port, served.local);
  if (result.status !== 0) throw new TailnetRefusal(`the ${name} service started on 127.0.0.1, but the exposure does not reach it: ${result.refusal ?? result.stderr}`);
}

function servedAddress(served: Served, dns: string): string {
  const origins = served.exposure.origins({ name: dns, port: served.port });
  return `${origins.find((origin) => origin.endsWith(`:${served.port}`)) ?? origins[0]}/`;
}
