/** HEY-542: an update delivers the release's alert rules to the running store. */
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { defaultPlace } from "../install-program.ts";
import { writeStoreFiles } from "../install-program/store-files.ts";
import { MONITORING_DIR } from "../journal.ts";
import { expectedRuns, missedRunRules } from "../render.ts";
import { refreshAlertRules } from "./refresh-alert-rules.ts";

const NEW_RULE = "collector-memory.yaml";
const OLD = "the rules before";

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
  assert.throws(refresh, /did not stay up on this release's alert rules; the files before them are back\. not running: grafana/);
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
