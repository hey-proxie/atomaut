// @ts-check
/** Writes, reloads, starts, restarts and deletes the systemd units of the services, and the slice and weights herdr's unit runs in. */
import { rmSync } from "node:fs";
import { basename, join } from "node:path";
import { HERDR_UNIT } from "../herdr/herdr-place.ts";
import { APPLY_WEIGHTS, RUNS_SLICE, RUNS_SLICE_TEXT, RUNS_WEIGHTS_DROPIN, RUNS_WEIGHTS_TEXT } from "./service-memory.ts";
import { unitEnvironment } from "./unit-environment.ts";
import { must } from "./command-runs.ts";
import { hasOldUnit, oldUnitFiles } from "./service-state.ts";
import type { ServiceName } from "./service-types.ts";
import type { ServiceDeps as ServiceDependencies, Unit } from "./index.types.ts";
import { systemdUserDirectory } from "./unit-files.ts";
import { didFreeTerminalPort } from "../terminal-holder/holder.ts";

/**
 * Deletes the unit files at `paths`, in that order, and has systemd forget them. One that is gone was deleted by an update or an `atomaut start` that ran at the same time.
 * @param paths the unit files
 * @param dependencies the machine
 */
export function deleteSystemdUnits(paths: readonly string[], dependencies: ServiceDependencies): void {
  for (const path of paths) rmSync(path, { force: true });
  dependencies.run("systemctl", ["--user", "daemon-reload"]);
}

/**
 * Have systemd, through `dependencies`, read `unit`, which runs `name`, start it at login and start it now. The old-named units stop starting at login in the same breath: a start that is refused, or a reboot before the
 * rename is finished, must not leave both. A failing disable is carried past, because the files it is about are deleted next.
 * @param name the service
 * @param unit the unit to install
 * @param dependencies the machine
 */
export function installSystemd(name: ServiceName, unit: Unit, dependencies: ServiceDependencies): void {
  if (name === "herdr") { writeRunsSlice(dependencies); writeRunsWeights(dependencies); }
  must(dependencies.run("systemctl", ["--user", "daemon-reload"]), "systemctl --user daemon-reload");
  if (name === "herdr") { liftRunsSliceCaps(dependencies); dependencies.run("systemctl", [...APPLY_WEIGHTS]); }
  must(dependencies.run("systemctl", ["--user", "enable", unit.id]), `systemctl --user enable ${unit.id}`);
  for (const path of oldUnitFiles(name, dependencies).toReversed()) dependencies.run("systemctl", ["--user", "disable", basename(path)]);
  const verb = name === "herdr" ? "start" : "restart";
  didFreePort(name, unit, dependencies);
  resetFailed(unit.id, dependencies);
  must(dependencies.run("systemctl", ["--user", verb, unit.id]), `systemctl --user ${verb} ${unit.id}`);
}

/**
 * Forget `unit`'s failures through `dependencies`, before a start or a restart: systemd refuses both for a unit that has reached its restart limit, so without this an update could not repair one (HEY-296).
 * The answer is not read: a unit the manager has not loaded has nothing to forget, and the start that follows says what is wrong.
 * @param unit the unit's name
 * @param dependencies the machine, which runs `systemctl`
 */
export function resetFailed(unit: string, dependencies: Pick<ServiceDependencies, "run">): void {
  dependencies.run("systemctl", ["--user", "reset-failed", unit]);
}

/**
 * Write the runs slice on a host whose herdr service was installed before it (HEY-141), and reload systemd. A unit's own settings reach such a host as any change to a unit does, through `update`'s migration;
 * the slice is no service's unit, so nothing else writes it. It reads and writes through `dependencies`, and reloads and lifts the slice's caps even when nothing was written, so a call that was refused is tried again.
 * Returns the files written.
 * @param dependencies the machine
 */
export function keepRunsSlice(dependencies: ServiceDependencies): readonly string[] {
  const hasHerdrUnit = hasOldUnit("herdr", dependencies) || dependencies.exists(join(systemdUserDirectory(dependencies), HERDR_UNIT.systemd));
  if (!hasHerdrUnit || dependencies.platform !== "linux") return [];
  const written = [...writeRunsSlice(dependencies), ...writeRunsWeights(dependencies)];
  must(dependencies.run("systemctl", ["--user", "daemon-reload"]), "systemctl --user daemon-reload");
  must(liftRunsSliceCaps(dependencies), `systemctl ${LIFT_SLICE_CAPS.join(" ")}`);
  must(dependencies.run("systemctl", [...APPLY_WEIGHTS]), `systemctl ${APPLY_WEIGHTS.join(" ")}`);
  return written;
}

const LIFT_SLICE_CAPS = ["--user", "set-property", "--runtime", RUNS_SLICE, "MemoryMax=infinity", "MemorySwapMax=infinity"];

/**
 * An earlier release capped the runs' slice (HEY-141), and a slice that is running is told, through `dependencies`, to drop its limits now, until the next boot (HEY-143). Returns how the call ended: a refusal does not
 * stop herdr from starting, whose old server `start herdr --move` has already stopped, and the next update lifts again and says when it cannot.
 */
const liftRunsSliceCaps = (dependencies: ServiceDependencies) => dependencies.run("systemctl", [...LIFT_SLICE_CAPS]);

/**
 * The runs' weights go in a drop-in of `agent.slice`, through `dependencies` (HEY-159). Returns the files written.
 * @param dependencies the machine
 */
function writeRunsWeights(dependencies: ServiceDependencies): readonly string[] {
  const path = join(systemdUserDirectory(dependencies), RUNS_WEIGHTS_DROPIN);
  if (dependencies.read(path) === RUNS_WEIGHTS_TEXT) return [];
  dependencies.write(path, RUNS_WEIGHTS_TEXT);
  return [path];
}

/**
 * herdr's panes hold the runs, so the slice every run is in is written beside its unit, through `dependencies` (HEY-141). Returns the files written.
 * @param dependencies the machine
 */
function writeRunsSlice(dependencies: ServiceDependencies): readonly string[] {
  const path = join(systemdUserDirectory(dependencies), RUNS_SLICE);
  if (dependencies.read(path) === RUNS_SLICE_TEXT) return [];
  dependencies.write(path, RUNS_SLICE_TEXT);
  return [path];
}

/**
 * Before the terminal starts, ends an older copy of it that holds its port (HEY-296, `terminal-holder/`): the port of `unit`, on the machine of `dependencies`. Nothing on macOS, or when `name` is another service.
 * @param name the service
 * @param unit the unit whose port is freed
 * @param dependencies the machine
 * @returns whether a copy was ended
 */
export function didFreePort(name: ServiceName, unit: Unit, dependencies: ServiceDependencies): boolean {
  const { portHost: host, uid, run } = dependencies;
  if (host === undefined || name !== "terminal" || unit.manager !== "systemd") return false;
  return didFreeTerminalPort({ id: unit.id, environment: unitEnvironment(unit, () => unit.text) ?? {} }, { host, uid, run });
}

/**
 * Restarts the systemd unit of `name`, which is `unit`, on `dependencies`, its port freed first (`didFreePort`). REFUSES as `restartUnit` does.
 * @param name the service
 * @param unit the unit to restart
 * @param dependencies the machine
 */
export function freeAndRestart(name: ServiceName, unit: Unit, dependencies: ServiceDependencies): void {
  didFreePort(name, unit, dependencies);
  restartUnit(unit.id, dependencies);
}

/**
 * Restart the systemd unit `id` through `dependencies`, its failures forgotten first. REFUSES a restart the manager refuses.
 * @param id the unit's name
 * @param dependencies the machine
 */
export function restartUnit(id: string, dependencies: ServiceDependencies): void {
  resetFailed(id, dependencies);
  must(dependencies.run("systemctl", ["--user", "restart", id]), `systemctl --user restart ${id}`);
}

/**
 * Start the oneshot service `job` through `dependencies`, its failures forgotten first. REFUSES a start the manager refuses.
 * It does not wait for the service: the oneshot runs `update`, which restarts the instance that asked for it, and waiting would hold that instance's loop while it is stopped.
 * @param job the oneshot service's unit name
 * @param dependencies the machine
 */
export function startJob(job: string, dependencies: ServiceDependencies): void {
  resetFailed(job, dependencies);
  must(dependencies.run("systemctl", ["--user", "start", "--no-block", job]), `systemctl --user start --no-block ${job}`);
}
