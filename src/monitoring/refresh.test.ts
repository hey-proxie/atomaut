/** HEY-372: an update brings the installed collector's rules up to date. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { upkeepSteps } from "../host-units.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { defaultPlace, type Place } from "./install.ts";
import { secretPatterns } from "./journal.ts";
import { refreshRules } from "./refresh.ts";
import { receiveConfig, serviceText, vectorConfig } from "./render.ts";

const STATED_INFO = "r' level=info$'";

/** A temporary place with the collector installed as given: its unit when `unit` says so (with the door for a shipper when `receive`), and `vector.yaml` holding `rules`, or else this release's without its ` level=info` rule. */
function installed({ unit = true, receive = false, rules }: { unit?: boolean; receive?: boolean; rules?: string } = {}) {
  const place = defaultPlace(tmpDir("monitoring-refresh-"));
  mkdirSync(place.dir, { recursive: true });
  mkdirSync(place.unitDir, { recursive: true });
  const current = vectorConfig(join(place.dir, "vector-data"), secretPatterns());
  const old = current.replaceAll(STATED_INFO, "r'never'");
  const door = receive ? ` --config "${place.dir}/receive.yaml"` : "";
  if (unit) writeFileSync(join(place.unitDir, "monitoring-vector.service"), serviceText("monitoring-vector.service", { DIR: place.dir, RECEIVE: door, TARGET: "" }));
  writeFileSync(join(place.dir, "vector.yaml"), rules ?? old);
  const read = (name = "vector.yaml") => readFileSync(join(place.dir, name), "utf8");
  return { place, current, old, read };
}

function assertQuiet(place: Place): void {
  const { ran, said, seams } = standIn(place.dir);
  refreshRules(place, seams);
  assert.deepEqual([ran, said], [[], []]);
}

/** A runner for the collector in `dir` that records each command and what `vector.yaml` held when it ran, and fails one whose words include `failing`. */
function standIn(dir: string, failing?: string) {
  const ran: { words: string; running: string }[] = [];
  const said: string[] = [];
  const run = (command: string, args: readonly string[]) => {
    const words = [command, ...args].join(" ").replaceAll(dir, "DIR");
    ran.push({ words, running: readFileSync(join(dir, "vector.yaml"), "utf8") });
    if (failing !== undefined && words.includes(failing)) throw new Error(`${failing}: refused`);
  };
  return { ran, said, seams: { run, say: (line: string) => void said.push(line) } };
}

const VALIDATE = "DIR/vector validate --no-environment DIR/vector.new.yaml";
const RESTART = "systemctl --user try-restart monitoring-vector.service";

test("old rules are replaced, validated first, then the collector is restarted and one line says so", () => {
  const { place, current, old, read } = installed();
  assert.ok(current.includes(STATED_INFO) && !old.includes(STATED_INFO));
  const { ran, said, seams } = standIn(place.dir);
  refreshRules(place, seams);
  assert.deepEqual(ran.map(({ words }) => words), [VALIDATE, RESTART]);
  assert.deepEqual(ran.map(({ running }) => running), [old, current]);
  assert.equal(read(), current);
  assert.equal(said.length, 1);
  assert.deepEqual(readdirSync(place.dir), ["vector.yaml"]);
});

test("rules that are current, a host with no collector and an uninstalled one with its folder left are untouched and silent", () => {
  const current = installed();
  writeFileSync(join(current.place.dir, "vector.yaml"), current.current);
  const uninstalled = installed({ unit: false });
  const bare = defaultPlace(tmpDir("monitoring-none-"));
  for (const place of [current.place, uninstalled.place]) assertQuiet(place);
  assert.equal(uninstalled.read(), uninstalled.old);
  refreshRules(bare, standIn(bare.dir).seams);
  assert.equal(existsSync(bare.dir), false);
});

test("the door for a shipping host is written and validated only where the unit names it", () => {
  const store = installed({ receive: true });
  const { ran, seams } = standIn(store.place.dir);
  refreshRules(store.place, seams);
  assert.equal(ran[0]?.words, `${VALIDATE} DIR/receive.new.yaml`);
  assert.equal(store.read("receive.yaml"), receiveConfig());
  const shipper = installed();
  refreshRules(shipper.place, standIn(shipper.place.dir).seams);
  assert.equal(existsSync(join(shipper.place.dir, "receive.yaml")), false);
});

test("rules Vector refuses leave the running ones, and nothing is restarted", () => {
  const { place, old, read } = installed({ receive: true });
  const { ran, said, seams } = standIn(place.dir, "validate");
  assert.throws(() => refreshRules(place, seams), /validate: refused/);
  assert.equal(ran.length, 1);
  assert.deepEqual([read(), said, readdirSync(place.dir)], [old, [], ["vector.yaml"]]);
});

test("a restart that fails puts the old files back, so that the next update tries again", () => {
  const { place, current, old, read } = installed({ receive: true });
  assert.throws(() => refreshRules(place, standIn(place.dir, "try-restart").seams), /try-restart: refused/);
  assert.deepEqual([read(), readdirSync(place.dir)], [old, ["vector.yaml"]]);
  refreshRules(place, standIn(place.dir).seams);
  assert.equal(read(), current);
});

test("an update's upkeep steps hold the monitoring rules", () => {
  assert.ok(upkeepSteps().some(({ name }) => name === "the monitoring rules"));
});
