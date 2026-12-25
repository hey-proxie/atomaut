// @ts-check
/** Writes, reloads, starts, restarts and deletes the systemd units of the services, and the slice and weights herdr's unit runs in. */
import { rmSync } from "node:fs";
import { basename, join } from "node:path";
import { HERDR_UNIT } from "../herdr/herdr-place.ts";
import { APPLY_WEIGHTS, RUNS_SLICE, RUNS_SLICE_TEXT, RUNS_WEIGHTS_DROPIN, RUNS_WEIGHTS_TEXT } from "./service-memory.ts";
import { didFreeTerminalPort } from "../terminal-holder/holder.ts";
import { unitEnvironment } from "./unit-environment.ts";
import { must } from "./command-runs.ts";
import { hasOldUnit, oldUnitFiles } from "./service-state.ts";
import type { ServiceDeps, ServiceName, Unit } from "./service-types.ts";
import { systemdUserDir } from "./unit-files.ts";

/**
 * Deletes the unit files at `paths`, in that order, and has systemd forget them. One that is gone was deleted by an update or an `atomaut start` that ran at the same time.
 * @param paths the unit files
 * @param deps the machine
 */
export function deleteSystemdUnits(paths: readonly string[], deps: ServiceDeps): void {
  paths.forEach((path) => rmSync(path, { force: true }));
  deps.run("systemctl", ["--user", "daemon-reload"]);
}

/**
 * Have systemd, through `deps`, read `unit`, which runs `name`, start it at login and start it now. The old-named units stop starting at login in the same breath: a start that is refused, or a reboot before the
 * rename is finished, must not leave both. A failing disable is carried past, because the files it is about are deleted next.
 */
export function installSystemd(name: ServiceName, unit: Unit, deps: ServiceDeps): void {
  if (name === "herdr") { writeRunsSlice(deps); writeRunsWeights(deps); }
  must(deps.run("systemctl", ["--user", "daemon-reload"]), "systemctl --user daemon-reload");
  if (name === "herdr") { liftRunsSliceCaps(deps); deps.run("systemctl", [...APPLY_WEIGHTS]); }
  must(deps.run("systemctl", ["--user", "enable", unit.id]), `systemctl --user enable ${unit.id}`);
  for (const path of oldUnitFiles(name, deps).toReversed()) deps.run("systemctl", ["--user", "disable", basename(path)]);
  const verb = name === "herdr" ? "start" : "restart";
  freePort(name, unit, deps);
  resetFailed(unit.id, deps);
  must(deps.run("systemctl", ["--user", verb, unit.id]), `systemctl --user ${verb} ${unit.id}`);
}

/**
 * Forget `unit`'s failures through `deps`, before a start or a restart: systemd refuses both for a unit that has reached its restart limit, so without this an update could not repair one (HEY-296).
 * The answer is not read: a unit the manager has not loaded has nothing to forget, and the start that follows says what is wrong.
 */
export function resetFailed(unit: string, deps: Pick<ServiceDeps, "run">): void {
  deps.run("systemctl", ["--user", "reset-failed", unit]);
}

/**
 * Write the runs slice on a host whose herdr service was installed before it (HEY-141), and reload systemd. A unit's own settings reach such a host as any change to a unit does, through `update`'s migration;
 * the slice is no service's unit, so nothing else writes it. It reads and writes through `deps`, and reloads and lifts the slice's caps even when nothing was written, so a call that was refused is tried again.
 * Returns the files written.
 */
export function keepRunsSlice(deps: ServiceDeps): readonly string[] {
  const hasHerdrUnit = deps.exists(join(systemdUserDir(deps), HERDR_UNIT.systemd)) || hasOldUnit("herdr", deps);
  if (deps.platform !== "linux" || !hasHerdrUnit) return [];
  const written = [...writeRunsSlice(deps), ...writeRunsWeights(deps)];
  must(deps.run("systemctl", ["--user", "daemon-reload"]), "systemctl --user daemon-reload");
  must(liftRunsSliceCaps(deps), `systemctl ${LIFT_SLICE_CAPS.join(" ")}`);
  must(deps.run("systemctl", [...APPLY_WEIGHTS]), `systemctl ${APPLY_WEIGHTS.join(" ")}`);
  return written;
}

const LIFT_SLICE_CAPS = ["--user", "set-property", "--runtime", RUNS_SLICE, "MemoryMax=infinity", "MemorySwapMax=infinity"];

/**
 * An earlier release capped the runs' slice (HEY-141), and a slice that is running is told, through `deps`, to drop its limits now, until the next boot (HEY-143). Returns how the call ended: a refusal does not
 * stop herdr from starting, whose old server `start herdr --move` has already stopped, and the next update lifts again and says when it cannot.
 */
const liftRunsSliceCaps = (deps: ServiceDeps) => deps.run("systemctl", [...LIFT_SLICE_CAPS]);

/** The runs' weights go in a drop-in of `agent.slice`, through `deps` (HEY-159). Returns the files written. */
function writeRunsWeights(deps: ServiceDeps): readonly string[] {
  const path = join(systemdUserDir(deps), RUNS_WEIGHTS_DROPIN);
  if (deps.read(path) === RUNS_WEIGHTS_TEXT) return [];
  deps.write(path, RUNS_WEIGHTS_TEXT);
  return [path];
}

/** herdr's panes hold the runs, so the slice every run is in is written beside its unit, through `deps` (HEY-141). Returns the files written. */
function writeRunsSlice(deps: ServiceDeps): readonly string[] {
  const path = join(systemdUserDir(deps), RUNS_SLICE);
  if (deps.read(path) === RUNS_SLICE_TEXT) return [];
  deps.write(path, RUNS_SLICE_TEXT);
  return [path];
}

/**
 * Before the terminal starts, ends an older copy of it that holds its port (HEY-296, `terminal-holder/`): the port of `unit`, on the machine of `deps`. Nothing on macOS, or when `name` is another service.
 * @returns whether a copy was ended
 */
export function freePort(name: ServiceName, unit: Unit, deps: ServiceDeps): boolean {
  const { portHost: host, uid, run } = deps;
  if (name !== "terminal" || unit.manager !== "systemd" || host === undefined) return false;
  return didFreeTerminalPort({ id: unit.id, environment: unitEnvironment(unit, () => unit.text) ?? {} }, { host, uid, run });
}

/** Restarts the systemd unit of `name`, which is `unit`, on `deps`, its port freed first (`freePort`). REFUSES as `restartUnit` does. */
export function freeAndRestart(name: ServiceName, unit: Unit, deps: ServiceDeps): void {
  freePort(name, unit, deps);
  restartUnit(unit.id, deps);
}

/** Restart the systemd unit `id` through `deps`, its failures forgotten first. REFUSES a restart the manager refuses. */
export function restartUnit(id: string, deps: ServiceDeps): void {
  resetFailed(id, deps);
  must(deps.run("systemctl", ["--user", "restart", id]), `systemctl --user restart ${id}`);
}

/**
 * Start the oneshot service `job` through `deps`, its failures forgotten first. REFUSES a start the manager refuses.
 * It does not wait for the service: the oneshot runs `update`, which restarts the instance that asked for it, and waiting would hold that instance's loop while it is stopped.
 * @param job the oneshot service's unit name
 * @param deps the machine
 */
export function startJob(job: string, deps: ServiceDeps): void {
  resetFailed(job, deps);
  must(deps.run("systemctl", ["--user", "start", "--no-block", job]), `systemctl --user start --no-block ${job}`);
}
