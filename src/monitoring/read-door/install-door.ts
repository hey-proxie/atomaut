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
const PROBE_PROGRAM = fileURLToPath(new URL("./probe-program.ts", import.meta.url));

/** The door's unit for the monitoring folder `directory`, which runs the installed tool through `tool`, the link an update moves. */
export function doorUnit(directory: string, tool: string = toolEntryOf(TOOL_ROOT)): string {
  return serviceText(DOOR_UNIT, { DIR: directory, TOOL: tool });
}

/** Throws unless the door of `directory` answers its probe, asked through `seams`. */
export function proveDoor(directory: string, seams: Pick<RefreshSeams, "run">): void {
  seams.run(process.execPath, [PROBE_PROGRAM, join(directory, SOCKET_FILE)]);
}

/** Stops the door and removes its socket, so that a tunnel started now goes past it. */
export function stopDoor(directory: string, seams: Pick<RefreshSeams, "run">): void {
  seams.run("systemctl", ["--user", "stop", DOOR_UNIT]);
  rmSync(join(directory, SOCKET_FILE), { force: true });
}

/** Installs or renews the door of the store in `place`. A host with no tunnel gets none, and a door somebody disabled stays disabled. */
export function refreshDoor({ place = defaultPlace(), seams = liveSeams, tool }: RefreshDoorOptions = {}): void {
  const script = join(place.dir, "tunnel.sh");
  if (!existsSync(join(place.unitDir, TUNNEL_UNIT)) || !existsSync(script)) return;
  const unit = join(place.unitDir, DOOR_UNIT);
  const installed = existsSync(unit) ? readFileSync(unit, "utf8") : null;
  if (installed !== null && !existsSync(join(place.dir, INSTALLING)) && !succeeds(seams, ["--user", "is-enabled", DOOR_UNIT])) return;
  const door: DoorInstall = { directory: place.dir, unit, script, seams, owed: join(place.dir, TUNNEL_OWED) };
  const old: OldFiles = { unit: installed, script: readFileSync(script, "utf8"), isTunnelRunning: succeeds(seams, ["--user", "is-active", TUNNEL_UNIT]) };
  try {
    startDoor(door, installed, doorUnit(place.dir, tool));
    moveTunnel(door, old);
  } catch (error) {
    putBack(door, old);
    throw error;
  }
}

/** Whether `systemctl` with `arguments_` succeeds. */
function succeeds(seams: RefreshSeams, arguments_: readonly string[]): boolean {
  try {
    seams.run("systemctl", arguments_);
    return true;
  } catch {
    return false;
  }
}

const systemctl = ({ seams }: DoorInstall, ...words: string[]): void => seams.run("systemctl", ["--user", ...words]);

/** Writes the floor and the unit, starts or restarts the door, which then runs this release's code, and waits until it answers. */
function startDoor(door: DoorInstall, installed: string | null, rendered: string): void {
  if (installed === null) {
    writeFileSync(door.owed, "");
    writeFileSync(join(door.directory, INSTALLING), "");
  }
  writeFloor(door.directory);
  if (installed !== rendered) {
    writeFileSync(door.unit, rendered);
    systemctl(door, "daemon-reload");
  }
  systemctl(door, "enable", DOOR_UNIT);
  rmSync(join(door.directory, INSTALLING), { force: true });
  systemctl(door, "restart", DOOR_UNIT);
  proveDoor(door.directory, door.seams);
}

/** Replaces the tunnel's script when it is not this release's, keeping the old one, and restarts the tunnel when that or a new door asks for it. A tunnel that ran must run still. */
function moveTunnel(door: DoorInstall, { script: installed, isTunnelRunning }: OldFiles): void {
  const rendered = tunnelScript();
  if (installed !== rendered) {
    writeFileSync(door.owed, "");
    copyFileSync(door.script, `${door.script}.bak`);
    writeFileSync(door.script, rendered);
  }
  if (!existsSync(door.owed)) return;
  systemctl(door, "try-restart", TUNNEL_UNIT);
  if (isTunnelRunning) {
    door.seams.settle();
    systemctl(door, "is-active", TUNNEL_UNIT);
    systemctl(door, "is-active", DOOR_UNIT);
  }
  rmSync(door.owed, { force: true });
  door.seams.say(`the read door in ${door.directory} is running and the tunnel ends at it`);
}

/** The old files go back, the door is stopped and its socket removed, so that the tunnel goes past it, and the tunnel is restarted. A door that was new is taken away again. */
function putBack(door: DoorInstall, { unit, script, isTunnelRunning }: OldFiles): void {
  succeeds(door.seams, ["--user", unit === null ? "disable" : "stop", ...(unit === null ? ["--now"] : []), DOOR_UNIT]);
  rmSync(join(door.directory, SOCKET_FILE), { force: true });
  if (unit === null) rmSync(door.unit, { force: true });
  else writeFileSync(door.unit, unit);
  writeFileSync(door.script, script);
  rmSync(join(door.directory, INSTALLING), { force: true });
  // The tunnel now goes past the door, so the next update that gets the door up must restart it.
  writeFileSync(door.owed, "");
  systemctl(door, "daemon-reload");
  // Said as the step's own failure, which a failed restart here must not take the place of.
  if (isTunnelRunning) succeeds(door.seams, ["--user", "restart", TUNNEL_UNIT]);
}
