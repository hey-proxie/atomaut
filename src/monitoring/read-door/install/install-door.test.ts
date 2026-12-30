/** HEY-592: an update brings the door to a store with a tunnel, and puts the old files back when the door or the tunnel does not stay up. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { defaultPlace } from "../../place.ts";
import { tunnelScript } from "../../render.ts";
import { FLOOR_FILE, floorOf, writeFloor } from "../log-reads/floor.ts";
import type { Refusal, StoreOptions } from "./install-door.test.types.ts";
import { doorUnit, refreshDoor } from "./install-door.ts";
import { DOOR_UNIT } from "./unit-name.ts";

const OLD_SCRIPT = "#!/bin/sh\n# the script of the release before\n";
const TOOL = "/home/x/.atomaut/tool/current";
const DOOR = "monitoring-door.service";
const TUNNEL = "monitoring-tunnel.service";
const NONE: Refusal = () => false;
const AT = Date.parse("2026-12-29T10:00:00.000Z");

/** A store with a `tunnel` installed unless told otherwise, and a stand-in that records each command and refuses one whose words `refused` picks. */
function store({ tunnel = true, refused = NONE }: StoreOptions = {}) {
  const place = defaultPlace(temporaryDirectory("door-install-"));
  mkdirSync(place.dir, { recursive: true });
  mkdirSync(place.unitDir, { recursive: true });
  if (tunnel) writeFileSync(join(place.unitDir, TUNNEL), "[Unit]\n");
  writeFileSync(join(place.dir, "tunnel.sh"), OLD_SCRIPT);
  const ran: string[] = [];
  const said: string[] = [];
  let isRefusing = refused;
  const run = (command: string, arguments_: readonly string[]) => {
    const words = command === process.execPath ? `probe ${arguments_[1] ?? ""}`.replace(place.dir, "DIR") : arguments_.slice(1).join(" ");
    ran.push(words);
    if (isRefusing(words)) throw new Error(`${words}: refused`);
  };
  const seams = { run, say: (line: string) => void said.push(line), settle: () => void ran.push("settle") };
  const refresh = (release = "v1.0.0") => refreshDoor({ place, seams, tool: TOOL, release });
  const read = (name: string, folder = place.dir) => (existsSync(join(folder, name)) ? readFileSync(join(folder, name), "utf8") : null);
  const refuse = (isNext: Refusal) => { isRefusing = isNext; };
  return { place, ran, said, refresh, read, refuse, unit: () => read(DOOR, place.unitDir) };
}

const FIRST_RUN = [`is-active ${TUNNEL}`, "daemon-reload", `enable ${DOOR}`, `restart ${DOOR}`, "probe DIR/read-door.sock", `try-restart ${TUNNEL}`, "settle", `is-active ${TUNNEL}`, `is-active ${DOOR}`];

const PROBE = "probe DIR/read-door.sock";
const RESTARTED = [`enable ${DOOR}`, `restart ${DOOR}`, PROBE];

test("the door's unit runs the installed tool through its current link, with its memory limit", () => {
  const unit = doorUnit("/d", TOOL);
  for (const line of [`ExecStart=%h/.local/bin/node "${TOOL}/src/monitoring/read-door/program.ts" "/d"`, "MemoryMax=192M", "Restart=always", "RestartSec=5"]) assert.ok(unit.split("\n").includes(line), line);
  assert.equal(DOOR_UNIT, DOOR);
});

test("the door answers before the tunnel's script is replaced and the tunnel restarted on it", () => {
  const { place, ran, said, refresh, read, unit } = store();
  refresh();
  assert.deepEqual(ran, FIRST_RUN);
  assert.equal(unit(), doorUnit(place.dir, TOOL));
  assert.deepEqual([read("tunnel.sh"), read("tunnel.sh.bak"), read("tunnel.owed")], [tunnelScript(), OLD_SCRIPT, null]);
  const floor = read(FLOOR_FILE) ?? "";
  assert.ok(floorOf(place.dir) !== null, floor);
  assert.equal(said.length, 1);
});

test("a second run of the same release asks the door and leaves it running, with the tunnel, its files and the floor as they are", () => {
  const { ran, said, refresh, read } = store();
  refresh();
  const floor = read(FLOOR_FILE);
  ran.length = 0;
  said.length = 0;
  refresh();
  assert.deepEqual(ran, [`is-enabled ${DOOR}`, `is-active ${TUNNEL}`, PROBE]);
  assert.deepEqual([read("tunnel.sh"), read("tunnel.sh.bak"), read(FLOOR_FILE), said], [tunnelScript(), OLD_SCRIPT, floor, []]);
});

test("a new release, and a checkout every time, restart the door on their code", () => {
  const { ran, refresh } = store();
  refresh();
  const ranFor = (release: string) => {
    ran.length = 0;
    refresh(release);
    return [...ran];
  };
  for (const release of ["v1.0.1", "", ""]) assert.deepEqual(ranFor(release), [`is-enabled ${DOOR}`, `is-active ${TUNNEL}`, ...RESTARTED], release);
});

test("a door of this release that does not answer is restarted", () => {
  const { ran, refresh, refuse } = store();
  refresh();
  ran.length = 0;
  let isFirst = true;
  refuse((words) => { const isRefused = words === PROBE && isFirst; isFirst &&= words !== PROBE; return isRefused; });
  refresh();
  assert.deepEqual(ran, [`is-enabled ${DOOR}`, `is-active ${TUNNEL}`, PROBE, ...RESTARTED]);
});

test("a host with no tunnel gets no door, and a door somebody disabled stays so", () => {
  const without = store({ tunnel: false });
  without.refresh();
  assert.deepEqual([without.ran, without.unit(), without.read(FLOOR_FILE)], [[], null, null]);
  const disabled = store();
  writeFileSync(join(disabled.place.unitDir, DOOR), "[Unit]\n");
  disabled.refuse((words) => words === `is-enabled ${DOOR}`);
  disabled.refresh();
  assert.deepEqual([disabled.ran, disabled.unit(), disabled.read("tunnel.sh")], [[`is-enabled ${DOOR}`], "[Unit]\n", OLD_SCRIPT]);
});

test("a new door that does not answer is taken away, and the tunnel is restarted on the old script", () => {
  const { ran, refresh, read, unit } = store({ refused: (words) => words.startsWith("probe") });
  assert.throws(refresh, /probe DIR\/read-door\.sock: refused/);
  assert.deepEqual(ran.slice(ran.indexOf("probe DIR/read-door.sock") + 1), [`disable --now ${DOOR}`, "daemon-reload", `restart ${TUNNEL}`]);
  assert.deepEqual([unit(), read("tunnel.sh"), read("tunnel.owed")], [null, OLD_SCRIPT, ""], "the restart stays owed for the update that gets the door up");
});

test("a tunnel that does not stay up gets its old script back, and its own failure is the one said", () => {
  let asked = 0;
  const { ran, refresh, read, unit } = store({ refused: (words) => (words === `is-active ${TUNNEL}` && (asked += 1) > 1) || words === `restart ${TUNNEL}` });
  assert.throws(refresh, /is-active monitoring-tunnel\.service: refused/);
  assert.equal(ran.at(-1), `restart ${TUNNEL}`);
  assert.deepEqual([unit(), read("tunnel.sh")], [null, OLD_SCRIPT]);
});

test("an installed door that fails on a new release gets its old unit back and is stopped, so that the tunnel goes past it", () => {
  const { place, ran, refresh, unit, read, refuse } = store();
  refresh();
  const old = "[Unit]\n# the door of the release before\n";
  writeFileSync(join(place.unitDir, DOOR), old);
  writeFileSync(join(place.dir, "read-door.sock"), "dead");
  refuse((words) => words.startsWith("probe"));
  ran.length = 0;
  assert.throws(refresh, /refused/);
  assert.deepEqual(ran.slice(-3), [`stop ${DOOR}`, "daemon-reload", `restart ${TUNNEL}`]);
  assert.deepEqual([unit(), read("tunnel.sh"), read("read-door.sock")], [old, tunnelScript(), null]);
});

test("a tunnel that was not running is not asked whether it stays up, and an update cut off before its restart restarts it next time", () => {
  const stopped = store({ refused: (words) => words === `is-active ${TUNNEL}` });
  stopped.refresh();
  assert.equal(stopped.ran.at(-1), `try-restart ${TUNNEL}`);
  stopped.refuse(() => false);
  writeFileSync(join(stopped.place.dir, "tunnel.owed"), "");
  stopped.ran.length = 0;
  stopped.refresh();
  assert.ok(stopped.ran.includes(`try-restart ${TUNNEL}`));
  assert.equal(stopped.read("tunnel.owed"), null);
});

test("after a door was undone, the update that gets it up restarts the tunnel on it", () => {
  const { place, ran, refresh, refuse, read } = store();
  refresh();
  refuse((words) => words.startsWith("probe"));
  assert.throws(refresh, /refused/);
  refuse(() => false);
  ran.length = 0;
  refresh();
  assert.ok(ran.includes(`try-restart ${TUNNEL}`), ran.join("\n"));
  assert.deepEqual([read("tunnel.owed"), read("tunnel.sh"), existsSync(join(place.dir, "door.installing"))], [null, tunnelScript(), false]);
});

test("a new door an update was cut off in before it was enabled is installed, not taken for a disabled one", () => {
  const { place, ran, refresh, refuse, unit } = store();
  writeFileSync(join(place.unitDir, DOOR), "[Unit]\n");
  writeFileSync(join(place.dir, "door.installing"), "");
  refuse((words) => words === `is-enabled ${DOOR}`);
  refresh();
  assert.ok(ran.includes(`enable ${DOOR}`));
  assert.deepEqual([unit(), existsSync(join(place.dir, "door.installing"))], [doorUnit(place.dir, TOOL), false]);
});

test("a floor that holds no whole time is written again, and a whole one is never moved", () => {
  const { place, read } = store();
  const written = ["", "2026", "2026-12-29T1"].map((broken) => rewritten(place.dir, broken));
  assert.deepEqual(written, [[null, AT], [null, AT], [null, AT]]);
  writeFloor(place.dir, AT + 1000);
  assert.equal(read(FLOOR_FILE), "2026-12-29T10:00:00.000Z\n");
});

/** What the floor in `directory` reads as when its file holds `broken`, and after it is written again. */
function rewritten(directory: string, broken: string): (number | null)[] {
  writeFileSync(join(directory, FLOOR_FILE), broken);
  const before = floorOf(directory);
  writeFloor(directory, AT);
  return [before, floorOf(directory)];
}
