/** HEY-372: an update brings the installed collector's rules up to date. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { defaultPlace } from "./install-program.ts";
import type { Place } from "./install.types.ts";
import type { CommandRecord, InstalledOptions, Refreshed, RefusalRule } from "./refresh.types.ts";
import { secretPatterns } from "./journal.ts";
import { refreshDashboards } from "./project-dashboards/refresh-dashboards.ts";
import { refreshReleaseScript, refreshRules } from "./refresh.ts";
import { receiveConfig, serviceText, vectorConfig } from "./render.ts";
import { installReleaseScript, RELEASE_SCRIPT } from "./tunnel.ts";

const STATED_INFO = "r' level=info$'";

/** A temporary place with the collector installed as given: its unit when `unit` says so (with the door for a shipper when `receive`), and `vector.yaml` holding this release's rules without its ` level=info` rule. */
function installed({ unit = true, receive = false }: InstalledOptions = {}) {
  const place = defaultPlace(temporaryDirectory("monitoring-refresh-"));
  mkdirSync(place.dir, { recursive: true });
  mkdirSync(place.unitDir, { recursive: true });
  const current = vectorConfig(join(place.dir, "vector-data"), secretPatterns());
  const old = current.replaceAll(STATED_INFO, "r'never'");
  const door = receive ? ` --config "${place.dir}/receive.yaml"` : "";
  if (unit) writeFileSync(join(place.unitDir, "monitoring-vector.service"), serviceText("monitoring-vector.service", { DIR: place.dir, RECEIVE: door, TARGET: "" }));
  writeFileSync(join(place.dir, "vector.yaml"), old);
  const read = (name = "vector.yaml") => readFileSync(join(place.dir, name), "utf8");
  return { place, current, old, read };
}

function assertQuiet(place: Place): void {
  const { ran, said, seams } = standIn(place.dir);
  refreshRules({ place, seams });
  assert.deepEqual([ran, said], [[], []]);
}

/** A runner for the collector in `directory` that records each command and what `vector.yaml` held when it ran, and refuses one whose words `isRefused` picks, given how often they were run. */
function standIn(directory: string, isRefused: RefusalRule = () => false) {
  const ran: CommandRecord[] = [];
  const said: string[] = [];
  const run = (command: string, arguments_: readonly string[]) => {
    const words = [command, ...arguments_].join(" ").replaceAll(directory, "DIR");
    ran.push({ words, running: readFileSync(join(directory, "vector.yaml"), "utf8") });
    if (isRefused(words, ran.filter((earlier) => earlier.words === words).length)) throw new Error(`${words}: refused`);
  };
  return { ran, said, seams: { run, say: (line: string) => void said.push(line), settle: () => void ran.push({ words: "settle", running: "" }) } };
}

const VALIDATE = "DIR/vector validate --no-environment DIR/vector.refresh.yaml";
const ACTIVE = "systemctl --user is-active monitoring-vector.service";
const TRY_RESTART = "systemctl --user try-restart monitoring-vector.service";
const RESTART = "systemctl --user restart monitoring-vector.service";

test("old rules are replaced, validated first and kept as a copy, then the running collector is restarted, asked again and one line says so", () => {
  const { place, current, old, read } = installed();
  assert.ok(current.includes(STATED_INFO) && !old.includes(STATED_INFO));
  const { ran, said, seams } = standIn(place.dir);
  refreshRules({ place, seams });
  assert.deepEqual(ran.map(({ words }) => words), [VALIDATE, ACTIVE, TRY_RESTART, "settle", ACTIVE]);
  assert.deepEqual([ran[0]?.running, ran[2]?.running], [old, current]);
  assert.deepEqual([read(), read("vector.yaml.bak")], [current, old]);
  assert.equal(said.length, 1);
  assert.deepEqual(readdirSync(place.dir).toSorted((a, b) => (a < b ? -1 : Number(a > b))), ["vector.yaml", "vector.yaml.bak"]);
});

test("a stopped collector gets the new files and is not asked whether it runs", () => {
  const { place, current, read } = installed();
  const { ran, seams } = standIn(place.dir, (words) => words === ACTIVE);
  refreshRules({ place, seams });
  assert.deepEqual(ran.map(({ words }) => words), [VALIDATE, ACTIVE, TRY_RESTART]);
  assert.equal(read(), current);
});

test("an update cut off before the restart restarts the collector the next time", () => {
  const { place, current } = installed();
  writeFileSync(join(place.dir, "vector.yaml"), current);
  writeFileSync(join(place.dir, "restart.owed"), "");
  const { ran, seams } = standIn(place.dir);
  refreshRules({ place, seams });
  assert.deepEqual(ran.map(({ words }) => words), [ACTIVE, TRY_RESTART, "settle", ACTIVE]);
  assert.equal(existsSync(join(place.dir, "restart.owed")), false);
});

test("rules that are current, a host with no collector and an uninstalled one with its folder left are untouched and silent", () => {
  const current = installed();
  writeFileSync(join(current.place.dir, "vector.yaml"), current.current);
  const uninstalled = installed({ unit: false });
  const bare = defaultPlace(temporaryDirectory("monitoring-none-"));
  for (const place of [current.place, uninstalled.place]) assertQuiet(place);
  assert.equal(uninstalled.read(), uninstalled.old);
  refreshRules({ place: bare, seams: standIn(bare.dir).seams });
  assert.equal(existsSync(bare.dir), false);
});

test("the door for a shipping host is written and validated only where the unit names it", () => {
  const store = installed({ receive: true });
  const { ran, seams } = standIn(store.place.dir);
  refreshRules({ place: store.place, seams });
  assert.equal(ran[0]?.words, `${VALIDATE} DIR/receive.refresh.yaml`);
  assert.equal(store.read("receive.yaml"), receiveConfig());
  const shipper = installed();
  refreshRules({ place: shipper.place, seams: standIn(shipper.place.dir).seams });
  assert.equal(existsSync(join(shipper.place.dir, "receive.yaml")), false);
});

test("rules Vector refuses leave the running ones, and nothing is restarted", () => {
  const { place, old, read } = installed({ receive: true });
  const { ran, said, seams } = standIn(place.dir, (words) => words === `${VALIDATE} DIR/receive.refresh.yaml`);
  assert.throws(() => refreshRules({ place, seams }), /validate .*: refused/);
  assert.equal(ran.length, 1);
  assert.deepEqual([read(), said, readdirSync(place.dir)], [old, [], ["vector.yaml"]]);
});

const FAILED_RESTARTS = {
  "a restart that is refused": (words: string) => words === TRY_RESTART,
  "a collector that stops after its restart": (words: string, times: number) => words === ACTIVE && times === 2,
};

for (const [name, fails] of Object.entries(FAILED_RESTARTS)) {
  test(`${name} puts the old files back and starts them, so that the next update tries again`, () => {
    const { place, current, old, read } = installed({ receive: true });
    const { ran, said, seams } = standIn(place.dir, fails);
    assert.throws(() => refreshRules({ place, seams }), /refused/);
    assert.deepEqual([ran.at(-1)?.words, ran.at(-1)?.running, said], [RESTART, old, []]);
    assert.equal(existsSync(join(place.dir, "restart.owed")), false);
    refreshRules({ place, seams: standIn(place.dir).seams });
    assert.equal(read(), current);
  });
}

test("an old release script is replaced by a new file and said once, and a session that runs the old one keeps it", () => {
  const { place } = installed();
  const script = join(place.dir, RELEASE_SCRIPT);
  installReleaseScript(place.dir);
  const current = readFileSync(script, "utf8");
  writeFileSync(script, "#!/bin/sh\necho old\n");
  const { ino } = statSync(script);
  const { ran, said, seams } = standIn(place.dir);
  refreshReleaseScript(place, seams);
  refreshReleaseScript(place, seams);
  assert.deepEqual([readFileSync(script, "utf8"), statSync(script).mode & 0o111, ran], [current, 0o111, []]);
  assert.notEqual(statSync(script).ino, ino, "moved into place, never written over: a shell reads its script as it goes");
  assert.deepEqual(said, [`${RELEASE_SCRIPT} in ${place.dir} was replaced with this release's`]);
});

test("a host with no release script gets none", () => {
  const { place } = installed();
  const { said, seams } = standIn(place.dir);
  refreshReleaseScript(place, seams);
  assert.deepEqual([existsSync(join(place.dir, RELEASE_SCRIPT)), said], [false, []]);
});

test("an old dashboard of atomaut's on a store is replaced with no command run, and said (HEY-497)", () => {
  const { place } = installed();
  writeFileSync(join(place.dir, "compose.yaml"), "compose");
  const { dashboard, said } = refreshedOldDashboard(place);
  assert.deepEqual([dashboard === "old", said.length > 0], [false, true]);
});

test("a shipper's old dashboard is left alone (HEY-497)", () => {
  const { dashboard, said } = refreshedOldDashboard(installed().place);
  assert.deepEqual([dashboard, said], ["old", []]);
});

/** What an old dashboard of `place` holds after a refresh that names no project, and what was said. */
function refreshedOldDashboard(place: Place): Refreshed {
  const path = join(place.dir, "grafana/dashboards/hosts-and-failures.json");
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "old");
  const said: string[] = [];
  refreshDashboards({ place, seams: { repositories: () => [], files: () => [], code: () => assert.fail("asked"), say: (line) => void said.push(line) } });
  return { dashboard: readFileSync(path, "utf8"), said };
}
