/** HEY-534: what the last update could not install is listed on the board of the store host. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { defaultPlace } from "../../monitoring/install-program.ts";
import { PROBLEMS_FILE } from "../../monitoring/project-dashboards/problem-record.ts";
import { recordProblems } from "../../monitoring/project-dashboards/problems.ts";
import { loadSignals } from "../board-signals/store.ts";
import { SOURCES } from "../board-signals/sweep.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { syncDashboardFiles } from "./sweep.ts";

const TROUBLE = { repository: "example/shop", file: "ops/a.json", reason: "it has no title", installed: true };

/** A store host and a board's state directory. */
function host() {
  const place = defaultPlace(temporaryDirectory("dashboard-files-"));
  const directory = temporaryDirectory("board-");
  mkdirSync(place.dir, { recursive: true });
  mkdirSync(place.unitDir, { recursive: true });
  writeFileSync(join(place.unitDir, "monitoring-vector.service"), "unit");
  writeFileSync(join(place.dir, "compose.yaml"), "compose");
  const listed = async () => {
    await syncDashboardFiles({ settings: { stateDir: directory } as PoolContext["settings"] }, place);
    return loadSignals(directory);
  };
  return { place, listed };
}

test("each problem is an item that says whether a copy stays, and goes with its problem", async () => {
  const { place, listed } = host();
  assert.deepEqual(await listed(), [], "no record");
  recordProblems(place.dir, [TROUBLE, { ...TROUBLE, file: "grafana/", installed: false }], 5);
  const [file, folder] = await listed();
  assert.deepEqual([file!.kind, file!.key, file!.target, file!.since], ["dashboard-not-installed", null, "example/shop ops/a.json", 5]);
  assert.equal(file!.reason, "the dashboard ops/a.json of example/shop is not installed: it has no title; the last good copy stays");
  assert.equal(folder!.reason, "the dashboards in grafana/ of example/shop are not updated: it has no title; none is installed");
  assert.match(file!.act, /dashboardFiles/);
  recordProblems(place.dir, [], 6);
  assert.deepEqual(await listed(), []);
});

test("a host with no store lists nothing, and a record that cannot be read throws", async () => {
  const { place, listed } = host();
  recordProblems(place.dir, [TROUBLE], 5);
  const signals = await listed();
  assert.equal(signals.length, 1);
  rmSync(join(place.unitDir, "monitoring-vector.service"));
  assert.deepEqual(await listed(), []);
  writeFileSync(join(place.unitDir, "monitoring-vector.service"), "unit");
  writeFileSync(join(place.dir, PROBLEMS_FILE), "{}");
  await assert.rejects(listed, /not a list/);
});

test("the board's sweep runs the source, over the store of the board's own user", async (context) => {
  const home = process.env.HOME;
  context.after(() => void (process.env.HOME = home));
  process.env.HOME = temporaryDirectory("dashboard-files-home-");
  const place = defaultPlace();
  const directory = temporaryDirectory("board-");
  mkdirSync(place.dir, { recursive: true });
  mkdirSync(place.unitDir, { recursive: true });
  writeFileSync(join(place.unitDir, "monitoring-vector.service"), "unit");
  writeFileSync(join(place.dir, "compose.yaml"), "compose");
  recordProblems(place.dir, [TROUBLE], 5);
  const source = SOURCES.find(({ name }) => name === "dashboard files");
  await source?.sync({ settings: { stateDir: directory } } as PoolContext);
  assert.deepEqual(loadSignals(directory).map(({ target }) => target), ["example/shop ops/a.json"]);
});
