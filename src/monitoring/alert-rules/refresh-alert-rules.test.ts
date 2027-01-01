/** HEY-542, HEY-648: an update delivers all of the release's Grafana provisioning files, the alert rules among them, to the running store. */
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { writeStoreFiles } from "../install-program/store-files.ts";
import { MONITORING_DIR } from "../journal.ts";
import { defaultPlace } from "../place.ts";
import { expectedRuns, missedRunRules } from "../render.ts";
import { refreshAlertRules } from "./refresh-alert-rules.ts";

const NEW_RULE = "collector-memory.yaml";
const OLD = "the rules before";
const DATASOURCES = "datasources/datasources.yaml";
const DASHBOARDS = "dashboards/dashboards.yaml";

/** Checks that a refresh of the store `options` describe writes, restarts and says nothing. */
function assertLeftAlone(options: Parameters<typeof store>[0]): void {
  const { refresh, read, restarts, said } = store(options);
  refresh();
  assert.deepEqual([read("rules.yaml"), restarts(), said], [OLD, 0, []], JSON.stringify(options));
}

/** A temporary store as the release before left it: no memory rule, and an older `rules.yaml`. `unit` says whether the collector's unit is there and `container` whether Compose knows a Grafana; `answers` says what the stand-in `docker` finds after each restart. */
function store({ unit = true, container = true } = {}) {
  const place = defaultPlace(temporaryDirectory("alert-rules-"));
  mkdirSync(place.unitDir, { recursive: true });
  if (unit) writeFileSync(join(place.unitDir, "monitoring-vector.service"), "unit");
  mkdirSync(place.dir, { recursive: true });
  writeStoreFiles(place.dir, 1000);
  const folder = join(place.dir, "grafana/provisioning/alerting");
  rmSync(join(folder, NEW_RULE));
  writeFileSync(join(folder, "rules.yaml"), OLD);
  const ran: string[] = [];
  const commands: string[] = [];
  const said: string[] = [];
  const answers = { status: (_restart: number) => "running", restarts: (_look: number) => 0, refused: false };
  const seen = { restarts: 0, looks: 0 };
  const docker = (commandArguments: readonly string[]) => {
    const words = commandArguments.join(" ").replace(/^compose --project-name atomaut-monitoring --project-directory \S+ --file \S+ /, "");
    ran.push(words);
    commands.push(commandArguments.join(" "));
    if (words === "ps --all --quiet grafana") return container ? "b\n" : "\n";
    if (words === "ps --all --quiet") return "a\nb\n";
    if (words.startsWith("inspect ")) return `a metrics exited 9\nb grafana ${answers.status(seen.restarts)} ${answers.restarts(seen.looks++)}`;
    if (words === "restart grafana") seen.restarts += 1;
    if (answers.refused) throw Object.assign(new Error(`${words}: failed`), { stderr: "daemon says why" });
    return "";
  };
  const seams = { docker, say: (line: string) => void said.push(line), settle: () => void ran.push("settle") };
  const refresh = () => refreshAlertRules({ place, seams });
  const read = (name: string) => readFileSync(join(folder, name), "utf8");
  const files = () => readdirSync(folder).toSorted(compareCodeUnits);
  const restarts = () => ran.filter((words) => words === "restart grafana").length;
  return { place, folder, ran, commands, said, answers, refresh, read, files, restarts };
}

const released = (name: string) => readFileSync(join(MONITORING_DIR, "grafana/provisioning/alerting", name), "utf8");
const releasedProvisioning = (path: string) => readFileSync(join(MONITORING_DIR, "grafana/provisioning", path), "utf8");

/** The text of the provisioning file at `path` of the store installed in `directory`. */
const installedFile = (directory: string, path: string) => readFileSync(join(directory, "grafana/provisioning", path), "utf8");

/** A store as `store()` makes it, whose data source and dashboard provider files are also older than the release's. */
function storeWithOldProvisioning() {
  const made = store();
  for (const path of [DATASOURCES, DASHBOARDS]) writeFileSync(join(made.place.dir, "grafana/provisioning", path), OLD);
  return made;
}

test("a new and a changed rule file are written and Grafana alone is restarted, and a second update runs nothing", () => {
  const { refresh, read, files, ran, said, place } = store();
  refresh();
  assert.deepEqual([read(NEW_RULE), read("rules.yaml")], [released(NEW_RULE), released("rules.yaml")]);
  assert.deepEqual(files(), [NEW_RULE, "host-silent.yaml", "rules.yaml", "should-have-run.yaml", "unit-stays-failed.yaml"]);
  assert.deepEqual(ran.filter((words) => words.startsWith("restart") || words === "settle"), ["restart grafana", "settle"]);
  assert.equal(existsSync(join(place.dir, "alerts.owed")), false);
  assert.equal(said.length, 1);
  ran.length = 0;
  refresh();
  assert.deepEqual([ran, said.length], [[], 1]);
});

test("the rendered missed-run rules keep the rules the installed file deletes", () => {
  const { refresh, read, folder } = store();
  const installed = missedRunRules([...expectedRuns(), { unit: "gone", within: "2h" }]);
  writeFileSync(join(folder, "should-have-run.yaml"), installed);
  refresh();
  assert.equal(read("should-have-run.yaml"), missedRunRules(expectedRuns(), ["should-run-gone"]));
});

test("a host that is no store, and a store whose containers were removed, are left alone", () => {
  for (const options of [{ unit: false }, { container: false }]) assertLeftAlone(options);
});

test("a Grafana that is not running after the wait gets the files before back, and the step throws", () => {
  const { refresh, read, files, answers, restarts, said, place, commands } = store();
  answers.status = (restart) => restart === 1 ? "exited" : "running";
  assert.throws(refresh, /did not stay up on this release's provisioning files; the files before them are back\. not running: grafana/);
  assert.ok(commands.every((command) => command.startsWith(`compose --project-name atomaut-monitoring --project-directory ${place.dir} `) || command.startsWith("inspect ")), commands.join("\n"));
  assert.equal(read("rules.yaml"), OLD);
  assert.equal(files().includes(NEW_RULE), false);
  assert.deepEqual([restarts(), said, existsSync(join(place.dir, "alerts.owed"))], [2, [], false]);
});

test("a Grafana that restarted during the wait is not one that stayed up", () => {
  const { refresh, read, answers } = store();
  const afterTheFirstWait = 1;
  answers.restarts = (look) => look === afterTheFirstWait ? 1 : 0;
  assert.throws(refresh, /restarting: grafana/);
  assert.equal(read("rules.yaml"), OLD);
});

test("a way back that fails too stays owed, and the next update restarts Grafana", () => {
  const { refresh, answers, restarts, place } = store();
  answers.refused = true;
  assert.throws(refresh, /did not start on them.*daemon says why/s);
  answers.refused = false;
  answers.status = () => "exited";
  assert.throws(refresh, /did not start on them|did not stay up/);
  assert.equal(existsSync(join(place.dir, "alerts.owed")), true);
  answers.status = () => "running";
  const before = restarts();
  refresh();
  assert.equal(restarts(), before + 1);
  assert.equal(existsSync(join(place.dir, "alerts.owed")), false);
});

test("an update cut off before the restart is finished by the next one, which can still put the files before back", () => {
  const { refresh, folder, files, read, restarts, place, answers } = store();
  cpSync(join(MONITORING_DIR, "grafana/provisioning/alerting"), folder, { recursive: true });
  writeFileSync(join(folder, "should-have-run.yaml"), missedRunRules());
  const neverWritten = { path: join(folder, "never-written.yaml"), installed: null };
  const noted = [{ path: join(folder, "rules.yaml"), installed: OLD }, { path: join(folder, NEW_RULE), installed: null }, neverWritten];
  writeFileSync(join(place.dir, "alerts.owed"), JSON.stringify(noted));
  answers.status = (restart) => restart === 1 ? "exited" : "running";
  assert.throws(refresh, /the files before them are back/);
  assert.deepEqual([read("rules.yaml"), files().includes(NEW_RULE), restarts(), existsSync(join(place.dir, "alerts.owed"))], [OLD, false, 2, false]);
});

test("a replaced file is kept outside the folder Grafana reads", () => {
  const { refresh, place } = store();
  refresh();
  assert.equal(readFileSync(join(place.dir, "alerting.bak/rules.yaml"), "utf8"), OLD);
  assert.deepEqual(readdirSync(join(place.dir, "alerting.bak")), ["rules.yaml"]);
});

test("a changed data source file and a changed dashboard provider file are written with one restart, and a second update runs nothing", () => {
  const { refresh, place, restarts, ran } = storeWithOldProvisioning();
  refresh();
  assert.deepEqual([DATASOURCES, DASHBOARDS].map((path) => installedFile(place.dir, path)), [DATASOURCES, DASHBOARDS].map(releasedProvisioning));
  assert.equal(restarts(), 1);
  ran.length = 0;
  refresh();
  assert.deepEqual(ran, []);
});

test("a store with no folder for a file the release ships gets the folder and the file", () => {
  const { refresh, place } = store();
  rmSync(join(place.dir, "grafana/provisioning/datasources"), { recursive: true });
  refresh();
  assert.equal(installedFile(place.dir, DATASOURCES), releasedProvisioning(DATASOURCES));
});

test("a Grafana that does not stay up gets the old data source and rule files back, and loses a new one", () => {
  const { refresh, place, answers, files } = storeWithOldProvisioning();
  rmSync(join(place.dir, "grafana/provisioning", DASHBOARDS));
  const startedOn: string[] = [];
  answers.status = (restart) => {
    startedOn.push(installedFile(place.dir, DATASOURCES));
    return restart === 1 ? "exited" : "running";
  };
  assert.throws(refresh, /the files before them are back/);
  assert.equal(startedOn[0], releasedProvisioning(DATASOURCES), "the new data source file was in place when Grafana was refused");
  assert.deepEqual([installedFile(place.dir, DATASOURCES), installedFile(place.dir, "alerting/rules.yaml")], [OLD, OLD]);
  assert.equal(files().includes(NEW_RULE), false);
  assert.equal(existsSync(join(place.dir, "grafana/provisioning", DASHBOARDS)), false);
});

test("a replaced data source file is kept in datasources.bak, and a rule file still in alerting.bak", () => {
  const { refresh, place } = storeWithOldProvisioning();
  refresh();
  assert.deepEqual([["datasources", "datasources.yaml"], ["alerting", "rules.yaml"]].map(([folder, name]) => readFileSync(join(place.dir, `${folder}.bak`, name), "utf8")), [OLD, OLD]);
});

test("a file changed since an update that is still owed is kept beside the backup of the one Grafana ran on", () => {
  const { refresh, folder, place } = store();
  writeFileSync(join(folder, "rules.yaml"), "edited by hand");
  writeFileSync(join(place.dir, "alerts.owed"), JSON.stringify([{ path: join(folder, "rules.yaml"), installed: OLD }]));
  refresh();
  assert.deepEqual(["rules.yaml", "rules.yaml.replaced"].map((name) => readFileSync(join(place.dir, "alerting.bak", name), "utf8")), [OLD, "edited by hand"]);
});
