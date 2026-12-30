/** The user services of an install: their files, and their start, check and removal. */

import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Options, Place, Seams } from "../install.types.ts";
import { doorUnit, proveDoor, stopDoor } from "../read-door/install/install-door.ts";
import { DOOR_UNIT } from "../read-door/install/unit-name.ts";
import { writeFloor } from "../read-door/log-reads/floor.ts";
import { collectorUnit, serviceText } from "../render.ts";

const EVERY_UNIT = ["monitoring-vector.service", DOOR_UNIT, "monitoring-tunnel.service"] as const;
type Unit = (typeof EVERY_UNIT)[number];

/** A restart succeeds as soon as the process is forked, and both services restart for ever: so each unit `options` installs is asked again after a wait, and `seams.run` (of `seams`) throws for one that is not active. */
export async function checkStillRunning(options: Options, seams: Seams): Promise<void> {
  await seams.settle();
  for (const unit of unitsOf(options)) seams.run("systemctl", ["--user", "is-active", unit]);
}

export function replaceServices(options: Options, place: Place, seams: Seams): void {
  mkdirSync(place.unitDir, { recursive: true });
  const units = unitsOf(options);
  const dropped = installedUnits(place).filter((unit) => !units.includes(unit));
  if (dropped.length > 0) removeServices(dropped, place, seams);
  for (const unit of units) writeFileSync(join(place.unitDir, unit), unitText(unit, options, place));
  seams.run("systemctl", ["--user", "daemon-reload"]);
  startUnits(units, place, seams);
}

/** Stops and deletes the `units` of `place`, running through `seams`. */
export function removeServices(units: readonly Unit[], place: Place, seams: Seams): void {
  for (const unit of units) {
    seams.run("systemctl", ["--user", "disable", "--now", unit]);
    rmSync(join(place.unitDir, unit));
  }
  seams.run("systemctl", ["--user", "daemon-reload"]);
}

export function installedUnits(place: Place): Unit[] {
  return EVERY_UNIT.filter((unit) => existsSync(join(place.unitDir, unit)));
}

/** Starts each of `units` in `place` through `seams`. A door that does not answer is stopped and fails the install only after the rest is started: the tunnel carries the lines without it. */
function startUnits(units: readonly Unit[], place: Place, seams: Seams): void {
  let doorFailure: Error | null = null;
  for (const unit of units) {
    if (unit === DOOR_UNIT) doorFailure = startDoorUnit(place, seams);
    else enableAndRestart(unit, seams);
  }
  if (doorFailure !== null) throw doorFailure;
}

/** Starts the door of `place` through `seams`, its floor written first, and returns why it does not answer. It is asked before the tunnel, which ends at it, is started. */
function startDoorUnit(place: Place, seams: Seams): Error | null {
  writeFloor(place.dir);
  enableAndRestart(DOOR_UNIT, seams);
  return doorProblem(place, seams);
}

/** Why the door of `place`, asked through `seams`, does not answer, after it is stopped; null when it does. */
function doorProblem(place: Place, seams: Seams): Error | null {
  try {
    proveDoor(place.dir, seams);
    return null;
  } catch (error) {
    stopDoor(place.dir, seams);
    return error as Error;
  }
}

/** What the file of `unit` holds for an install with `options` in `place`. */
function unitText(unit: Unit, options: Options, place: Place): string {
  if (unit === "monitoring-vector.service") return collectorUnit({ directory: place.dir, isReceiving: options.tunnelTo !== null });
  if (unit === DOOR_UNIT) return doorUnit(place.dir);
  return serviceText(unit, { DIR: place.dir, TARGET: options.tunnelTo ?? "" });
}

export function unitsOf(options: Options): Unit[] {
  return options.tunnelTo === null ? ["monitoring-vector.service"] : ["monitoring-vector.service", DOOR_UNIT, "monitoring-tunnel.service"];
}

/** Restarted and not only started, so that a second install runs the files it has just written for `unit`, through `seams`. */
function enableAndRestart(unit: Unit, seams: Seams): void {
  seams.run("systemctl", ["--user", "enable", unit]);
  seams.run("systemctl", ["--user", "restart", unit]);
}
