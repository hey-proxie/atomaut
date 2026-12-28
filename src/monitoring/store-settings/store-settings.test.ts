/** HEY-511: an update applies a changed `compose.yaml` to the running store. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { defaultPlace } from "../install-program.ts";
import type { Answers, BrokenStore, StoreOptions } from "./store-settings.test.types.ts";
import { refreshStoreSettings } from "./store-settings.ts";

const OLD = "old";
const NEW = "new";

/** A temporary store whose installed file is `installed`, with the collector's unit when `unit` says so, and a release of a new file; `answers` says what the stand-in `docker` finds. */
function store({ installed = OLD, unit = true }: StoreOptions = {}) {
  const place = defaultPlace(temporaryDirectory("store-settings-"));
  mkdirSync(place.dir, { recursive: true });
  mkdirSync(place.unitDir, { recursive: true });
  if (unit) writeFileSync(join(place.unitDir, "monitoring-vector.service"), "unit");
  writeFileSync(join(place.dir, "compose.yaml"), installed);
  const releaseFile = join(temporaryDirectory("store-release-"), "compose.yaml");
  writeFileSync(releaseFile, NEW);
  const ran: string[] = [];
  const said: string[] = [];
  const answers: Answers = { refused: () => false, containers: () => ["a metrics running 0", "b grafana running 4"] };
  let looks = 0;
  const docker = (commandArguments: readonly string[]) => {
    const words = commandArguments.join(" ").replace(/^compose --project-name atomaut-monitoring --project-directory \S+ --file \S+\//, "");
    const installedNow = readFileSync(join(place.dir, "compose.yaml"), "utf8");
    ran.push(words);
    if (answers.refused(words, installedNow)) throw Object.assign(new Error(`${words}: failed`), { stderr: "daemon says why" });
    if (words.endsWith("ps --all --quiet")) return answers.containers(installedNow, looks).map((line) => line.split(" ", 1)[0]).join("\n");
    if (words.startsWith("inspect ")) return answers.containers(installedNow, looks++).join("\n");
    if (words.endsWith("config --services")) return "metrics\ngrafana\n";
    return "";
  };
  const seams = { release: releaseFile, docker, say: (line: string) => void said.push(line), settle: () => void ran.push("settle") };
  const refresh = () => refreshStoreSettings({ place, seams });
  const read = (name = "compose.yaml") => readFileSync(join(place.dir, name), "utf8");
  const has = (name: string) => existsSync(join(place.dir, name));
  const ups = () => ran.filter((words) => words.endsWith("up --detach"));
  const takeRan = () => ran.splice(0);
  return { place, releaseFile, ran, said, answers, refresh, read, has, ups, takeRan };
}

test("a changed file is checked and its images fetched beside the running store, applied once, and a second update runs nothing", () => {
  const { refresh, ran, said, read, takeRan, place } = store();
  refresh();
  assert.deepEqual(ran.map((words) => words.replace(/^inspect --format .* (a b)$/, "inspect $1")), [
    "compose.yaml ps --all --quiet", "compose.new.yaml config --quiet", "compose.new.yaml pull --quiet --policy missing", "compose.yaml up --detach", "compose.yaml ps --all --quiet", "inspect a b", "settle",
    "compose.yaml ps --all --quiet", "inspect a b", "compose.yaml config --services",
  ]);
  assert.deepEqual([read(), read("compose.yaml.bak")], [NEW, OLD]);
  assert.deepEqual(readdirSync(place.dir).toSorted((a, b) => a.localeCompare(b)), ["compose.yaml", "compose.yaml.bak"]);
  assert.equal(said.length, 1);
  takeRan();
  refresh();
  assert.deepEqual([ran, said.length], [[], 1]);
});

test("an unchanged file starts nothing and says nothing", () => {
  const { refresh, ran, said } = store({ installed: NEW });
  refresh();
  assert.deepEqual([ran, said], [[], []]);
});

test("a host without the store runs nothing", () => {
  const { refresh, ran, read } = store({ unit: false });
  refresh();
  assert.deepEqual([ran, read()], [[], OLD]);
});

test("a store with no container is left alone, as after an uninstall on a host that ships elsewhere now", () => {
  const { refresh, ran, said, read, answers } = store();
  answers.containers = () => [];
  refresh();
  assert.deepEqual([ran, said, read()], [["compose.yaml ps --all --quiet"], [], OLD]);
});

test("an owed apply runs though no container is left, as when an update was cut off while Compose replaced them", () => {
  const { refresh, ups, answers, place } = store();
  writeFileSync(join(place.dir, "store.owed"), "");
  let isUp = false;
  answers.containers = () => (isUp ? ["a metrics running 0", "b grafana running 0"] : []);
  answers.refused = (words) => { isUp ||= words.endsWith("up --detach"); return false; };
  refresh();
  assert.equal(ups().length, 1);
});

test("a container that first appears after the start and has already restarted counts from 0", () => {
  const { refresh, answers } = store();
  answers.containers = (_installed, look) => (look === 0 ? ["b grafana running 4"] : ["a metrics running 1", "b grafana running 4"]);
  assert.throws(refresh, /restarting: metrics/);
});

test("with no container left after the start nothing is inspected, and every service is said not to run", () => {
  const { refresh, answers, ran } = store();
  answers.containers = (installed) => (installed === NEW ? [] : ["a metrics running 0"]);
  assert.throws(refresh, /not running: metrics, grafana/);
  assert.ok(ran.every((words) => words !== "inspect" && !words.endsWith("}}")), ran.join("\n"));
});

test("no command takes the store down or touches its volumes", () => {
  const { refresh, ran, answers } = store();
  answers.refused = (words, installed) => words.endsWith("up --detach") && installed === NEW;
  assert.throws(refresh);
  assert.ok(ran.every((words) => !/\bdown\b|--volumes|--renew-anon-volumes|--force-recreate|\brm\b/.test(words)), ran.join("\n"));
});

test("an apply that is still owed is run again, though the file is the release's", () => {
  const { refresh, ups, has, place } = store({ installed: NEW });
  writeFileSync(join(place.dir, "store.owed"), "");
  refresh();
  assert.deepEqual([ups().length, has("store.owed")], [1, false]);
});

test("a new file while an apply is owed keeps the backup, since the installed file never ran", () => {
  const { refresh, read, place } = store({ installed: "half applied" });
  writeFileSync(join(place.dir, "store.owed"), "");
  writeFileSync(join(place.dir, "compose.yaml.bak"), OLD);
  refresh();
  assert.deepEqual([read(), read("compose.yaml.bak")], [NEW, OLD]);
});

for (const step of ["config --quiet", "pull --quiet --policy missing"]) {
  test(`a failed ${step} changes nothing, says why, and the next update tries again`, () => {
    const { refresh, ran, answers, read, has, takeRan } = store();
    answers.refused = (words) => words.endsWith(step);
    assert.throws(refresh, /daemon says why/);
    assert.deepEqual([read(), has("compose.new.yaml"), has("store.owed"), has("compose.refused")], [OLD, false, false, false]);
    assert.ok(ran.every((words) => !words.endsWith("up --detach")));
    takeRan();
    answers.refused = () => false;
    refresh();
    assert.equal(read(), NEW);
  });
}

const BROKEN_STORES: readonly BrokenStore[] = [
  ["does not run", (installed) => [`a metrics ${installed === NEW ? "restarting" : "running"} 0`, "b grafana running 4"], /not running: metrics/],
  ["has no container", () => ["b grafana running 4"], /not running: metrics/],
  ["restarts", (_installed, look) => [`a metrics running ${look}`, "b grafana running 4"], /restarting: metrics/],
];

for (const [what, containers, why] of BROKEN_STORES) {
  test(`a service that ${what} brings the old file back, and the same release is not tried again`, () => {
    const { refresh, ups, answers, read, has, said, takeRan } = store();
    answers.containers = containers;
    assert.throws(refresh, why);
    assert.deepEqual([read(), ups().length, has("store.owed"), said], [OLD, 2, false, []]);
    takeRan();
    assert.throws(refresh, /did not stay up/);
    assert.deepEqual([ups(), read()], [[], OLD]);
  });
}

test("an up that fails brings the old file back, and another release's file is tried and clears the record", () => {
  const { refresh, answers, read, has, releaseFile, takeRan, ups } = store();
  answers.refused = (words, installed) => words.endsWith("up --detach") && installed === NEW;
  assert.throws(refresh, /did not stay up.*daemon says why/s);
  assert.equal(read(), OLD);
  takeRan();
  writeFileSync(releaseFile, "newer");
  refresh();
  assert.deepEqual([read(), ups().length, has("compose.refused")], ["newer", 1, false]);
});

test("a way back that did not finish is finished by the next update, on the old file", () => {
  const { refresh, answers, read, has, takeRan, ups } = store();
  answers.refused = (words) => words.endsWith("up --detach");
  assert.throws(refresh, /did not start on it.*compose\.yaml up --detach: failed.*compose\.yaml up --detach: failed/s);
  assert.deepEqual([read(), has("store.owed")], [OLD, true]);
  takeRan();
  answers.refused = () => false;
  assert.throws(refresh, /did not stay up/);
  assert.deepEqual([ups().length, read(), has("store.owed")], [1, OLD, false]);
});

test("a release that returns to the installed file forgets the refused one", () => {
  const { refresh, answers, has, releaseFile } = store();
  answers.refused = (words, installed) => words.endsWith("up --detach") && installed === NEW;
  assert.throws(refresh);
  writeFileSync(releaseFile, OLD);
  refresh();
  assert.equal(has("compose.refused"), false);
});
