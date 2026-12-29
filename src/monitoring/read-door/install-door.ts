/**
 * Brings the read door to an installed store, as a step of `atomaut update`, and the pieces the installer shares. It acts only where the store has a tunnel. The tunnel is moved to the door only once the door
 * answers, and when the door or the tunnel does not stay up, the old files go back.
 * @module
 */
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { TOOL_ROOT } from "../../install/paths.ts";
import { toolEntryOf } from "../../install/tool-copy/tool-versions.ts";
import type { Place } from "../install.types.ts";
import { defaultPlace } from "../place.ts";
import { liveSeams } from "../refresh.ts";
import type { RefreshSeams } from "../refresh.types.ts";
import { serviceText, tunnelScript } from "../render.ts";
import { writeFloor } from "./floor.ts";
import type { DoorInstall, OldFiles, RefreshDoorOptions } from "./install-door.types.ts";
import { SOCKET_FILE } from "./serve.ts";

export const DOOR_UNIT = "monitoring-door.service";
const TUNNEL_UNIT = "monitoring-tunnel.service";
/** Left in the monitoring folder while the tunnel has not restarted on its way through the door, so that an update cut off in between restarts it the next time. */
const TUNNEL_OWED = "tunnel.owed";
/** Left there until a new door is enabled, so that one an update was cut off in is not taken for one somebody disabled. */
const INSTALLING = "door.installing";
const PROBE_PROGRAM = fileURLToPath(new URL("probe-program.ts", import.meta.url));

/** Installs or renews the door of the store in `place`, running through `seams`, on the installed `tool`. A host with no tunnel gets none, and a door somebody disabled stays disabled. */
export function refreshDoor({ place = defaultPlace(), seams = liveSeams, tool }: RefreshDoorOptions = {}): void {
  const door = doorToInstall(place, seams);
  if (door !== null) installDoor(door, oldFilesOf(door), doorUnit(door.directory, tool));
}

function doorToInstall(place: Place, seams: RefreshSeams): DoorInstall | null {
  const script = join(place.dir, "tunnel.sh");
  if (!existsSync(join(place.unitDir, TUNNEL_UNIT)) || !existsSync(script)) return null;
  const door: DoorInstall = { directory: place.dir, unit: join(place.unitDir, DOOR_UNIT), script, seams, owed: join(place.dir, TUNNEL_OWED), installing: join(place.dir, INSTALLING) };
  return isDisabled(door) ? null : door;
}

function isDisabled({ unit, installing, seams }: DoorInstall): boolean {
  if (!existsSync(unit) || existsSync(installing)) return false;
  return !succeeds(seams, ["--user", "is-enabled", DOOR_UNIT]);
}

/** The door's `unit` and the tunnel's `script` that the store has now, and whether `seams` say its tunnel runs. */
function oldFilesOf({ unit, script, seams }: DoorInstall): OldFiles {
  const installed = existsSync(unit) ? readFileSync(unit, "utf8") : null;
  return { unit: installed, script: readFileSync(script, "utf8"), isTunnelRunning: succeeds(seams, ["--user", "is-active", TUNNEL_UNIT]) };
}

function installDoor(door: DoorInstall, old: OldFiles, rendered: string): void {
  try {
    startDoor(door, old.unit, rendered);
    moveTunnel(door, old);
  } catch (error) {
    putBack(door, old);
    throw error;
  }
}

/** Writes the floor and the unit of `door` as `rendered`, where it differs from the `installed` one, and starts or restarts the door, which then runs this release's code. */
function startDoor(door: DoorInstall, installed: string | null, rendered: string): void {
  if (installed === null) markNew(door);
  writeFloor(door.directory);
  if (installed !== rendered) replaceUnit(door, rendered);
  restartDoor(door);
}

function markNew({ owed, installing }: DoorInstall): void {
  writeFileSync(owed, "");
  writeFileSync(installing, "");
}

function replaceUnit(door: DoorInstall, rendered: string): void {
  writeFileSync(door.unit, rendered);
  systemctl(door, "daemon-reload");
}

/** Enables and restarts the `door`, and waits until it answers. */
function restartDoor(door: DoorInstall): void {
  systemctl(door, "enable", DOOR_UNIT);
  rmSync(door.installing, { force: true });
  systemctl(door, "restart", DOOR_UNIT);
  proveDoor(door.directory, door.seams);
}

/** Replaces the tunnel's `script` when it is not this release's, keeping the old one, and restarts the tunnel when that or a new `door` asks for it. A tunnel that `isTunnelRunning` must run still. */
function moveTunnel(door: DoorInstall, { script, isTunnelRunning }: OldFiles): void {
  const rendered = tunnelScript();
  if (script !== rendered) replaceScript(door, rendered);
  if (!existsSync(door.owed)) return;
  systemctl(door, "try-restart", TUNNEL_UNIT);
  if (isTunnelRunning) proveStays(door);
  rmSync(door.owed, { force: true });
  door.seams.say(`the read door in ${door.directory} is running and the tunnel ends at it`);
}

function replaceScript({ owed, script }: DoorInstall, rendered: string): void {
  writeFileSync(owed, "");
  copyFileSync(script, `${script}.bak`);
  writeFileSync(script, rendered);
}

function proveStays(door: DoorInstall): void {
  door.seams.settle();
  systemctl(door, "is-active", TUNNEL_UNIT);
  systemctl(door, "is-active", DOOR_UNIT);
}

/**
 * The old `unit` and `script` of the `door` go back, it is stopped and its socket removed, so that the tunnel goes past it, and a tunnel that `isTunnelRunning` is restarted. A door that was new is taken away again.
 * The restart stays owed, for the update that gets the door up. A tunnel that fails to restart here does not take the place of the failure that is said.
 */
function putBack(door: DoorInstall, { unit, script, isTunnelRunning }: OldFiles): void {
  succeeds(door.seams, unit === null ? ["--user", "disable", "--now", DOOR_UNIT] : ["--user", "stop", DOOR_UNIT]);
  rmSync(join(door.directory, SOCKET_FILE), { force: true });
  if (unit === null) rmSync(door.unit, { force: true });
  else writeFileSync(door.unit, unit);
  writeFileSync(door.script, script);
  rmSync(door.installing, { force: true });
  writeFileSync(door.owed, "");
  systemctl(door, "daemon-reload");
  if (isTunnelRunning) succeeds(door.seams, ["--user", "restart", TUNNEL_UNIT]);
}

/** Whether `systemctl` with `arguments_`, run through `seams`, succeeds. */
function succeeds(seams: RefreshSeams, arguments_: readonly string[]): boolean {
  try {
    seams.run("systemctl", arguments_);
    return true;
  } catch {
    return false;
  }
}

const systemctl = ({ seams }: DoorInstall, ...words: string[]): void => seams.run("systemctl", ["--user", ...words]);

/** The door's unit for the monitoring folder `directory`, which runs the installed tool through `tool`, the link an update moves. */
export function doorUnit(directory: string, tool: string = toolEntryOf(TOOL_ROOT)): string {
  return serviceText(DOOR_UNIT, { DIR: directory, TOOL: tool });
}

/** Throws unless the door of `directory` answers its probe, asked through `seams`. */
export function proveDoor(directory: string, seams: Pick<RefreshSeams, "run">): void {
  seams.run(process.execPath, [PROBE_PROGRAM, join(directory, SOCKET_FILE)]);
}

/** Stops the door of `directory`, through `seams`, and removes its socket, so that a tunnel started now goes past it. */
export function stopDoor(directory: string, seams: Pick<RefreshSeams, "run">): void {
  seams.run("systemctl", ["--user", "stop", DOOR_UNIT]);
  rmSync(join(directory, SOCKET_FILE), { force: true });
}
