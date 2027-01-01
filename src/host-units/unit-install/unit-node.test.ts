/**
 * HEY-35: A SHIPPED UNIT STARTS `%h/.local/bin/node`, AND ON A HOST WHOSE NODE IS ELSEWHERE NOTHING PUT ONE THERE. Every such unit installed, read current, and failed `203/EXEC`, so the `/tmp`
 * janitor had never run. Both installs link the node they run under, and `host:check` says when a unit's node is not there.
 *
 * `host-units-project.ts` is the FIRST of the tool imports: it makes a fixture project the tool's before `host-units/` resolves one (#3233).
 */
import "../../packaging/host-units-project.ts";

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { hostProbes } from "../../lib/stand-ins/host-probes.test.support.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { writeStoreFiles } from "../../monitoring/install-program/store-files.ts";
import { secretPatterns } from "../../monitoring/journal.ts";
import { defaultPlace } from "../../monitoring/place.ts";
import { collectorUnit, vectorConfig } from "../../monitoring/render.ts";
import { hostUnitDrift } from "../unit-drift/installed-unit-drift.ts";
import { missingUnitNodes } from "../unit-drift/missing-program-findings.ts";
import { hostInstallUnattended, hostUnitsInstallWithNode, upkeepSteps } from "./unit-install-passes.ts";
import { bareHost, SERVICE } from "./unit-node.test.support.ts";
import { installUnitNode } from "./unit-node.ts";
import type { ManagerCall } from "./unit-node.types.ts";

after(standInForFile(hostProbes));

test("HEY-35: a host that declares its binDir elsewhere gets one there too, for the scripts' bare `node`", () => {
  const binDirectory = join(realpathSync(temporaryDirectory("unit-node-bin-")), "bin");
  const staged = bareHost({ binDir: binDirectory });
  assert.deepEqual(installUnitNode(staged.deps), [staged.node, join(binDirectory, "node")]);
  assert.equal(readlinkSync(join(binDirectory, "node")), process.execPath);
});

test("HEY-35: a node that is already there is the host's, a file or a working link, and is left alone", () => {
  const staged = bareHost();
  mkdirSync(join(staged.home, ".local/bin"), { recursive: true });
  writeFileSync(staged.node, "#!/bin/sh\n", { mode: 0o755 });
  assert.deepEqual(installUnitNode(staged.deps), []);
  assert.equal(readFileSync(staged.node, "utf8"), "#!/bin/sh\n");
  rmSync(staged.node);
  symlinkSync("/bin/sh", staged.node);
  assert.deepEqual(installUnitNode(staged.deps), []);
  assert.equal(readlinkSync(staged.node), "/bin/sh");
});

test("HEY-35: a link whose node was removed is made again", () => {
  const staged = bareHost();
  mkdirSync(join(staged.home, ".local/bin"), { recursive: true });
  symlinkSync(join(staged.home, "removed-version/bin/node"), staged.node);
  assert.deepEqual(installUnitNode(staged.deps), [staged.node]);
  assert.equal(readlinkSync(staged.node), process.execPath);
});

test("HEY-35: something there that cannot be run is not replaced, and the unattended install says it failed", () => {
  const staged = bareHost();
  mkdirSync(join(staged.home, ".local/bin"), { recursive: true });
  writeFileSync(staged.node, "not a program");
  chmodSync(staged.node, 0o644);
  const said: string[] = [];
  const steps = upkeepSteps(staged.deps).filter(({ name }) => name === "the units' node");
  const failed = hostInstallUnattended({ steps, err: (line) => { said.push(line); } });
  assert.equal(failed.length, 1);
  assert.ok(failed[0].startsWith(`COULD NOT INSTALL the units' node: ${staged.node} is there and cannot be run`), failed[0]);
  assert.deepEqual(said, failed);
  assert.equal(readFileSync(staged.node, "utf8"), "not a program");

  rmSync(staged.node);
  mkdirSync(staged.node);
  assert.throws(() => installUnitNode(staged.deps), /is there and cannot be run/, "a directory is not a node either");
});

test("HEY-35: a person's install whose node cannot be linked still installs the units, and says what failed", () => {
  const staged = bareHost();
  mkdirSync(staged.node, { recursive: true });
  const said: string[] = [];
  const { units, failed } = hostUnitsInstallWithNode({ ...staged.deps, err: (line: string) => { said.push(line); } });
  assert.ok(units.includes(SERVICE) && existsSync(join(staged.deps.installedDir, SERVICE)), units.join(','));
  assert.equal(failed.length, 1);
  assert.ok(failed[0].startsWith("COULD NOT INSTALL the units' node: "), failed[0]);
  assert.deepEqual(said, failed);
});

test("HEY-35: `host:check` reports a node that is there and cannot be run", () => {
  const staged = bareHost();
  hostUnitsInstallWithNode(staged.deps);
  const findings = () => missingUnitNodes({ ...staged.deps, home: staged.home });
  rmSync(staged.node);
  writeFileSync(staged.node, "not a program", { mode: 0o644 });
  assert.deepEqual(findings().map(({ unit, manualFix }) => [unit, manualFix]), [[SERVICE, undefined]]);
  assert.match(findings()[0].detail, /has to be moved aside/);
});

test("HEY-35: `host:check` leaves a node the install does not link to a person", () => {
  const staged = bareHost();
  hostUnitsInstallWithNode(staged.deps);
  const findings = () => missingUnitNodes({ ...staged.deps, home: staged.home });
  const elsewhere = join(staged.home, "opt/bin/node");
  writeFileSync(join(staged.deps.installedDir, "a11ign-own.service"), `[Service]\nExecStart=${elsewhere} src/own.ts\n`);
  assert.deepEqual(findings().map(({ unit, manualFix }) => [unit, manualFix]), [["a11ign-own.service", true]]);
  assert.doesNotMatch(findings()[0].detail, /host:install` links/);
});

test("HEY-35: `host:check` names the unit whose node is not there, though the unit is installed and current", () => {
  const staged = bareHost();
  hostUnitsInstallWithNode(staged.deps);
  const findings = () => missingUnitNodes({ ...staged.deps, home: staged.home });
  assert.deepEqual(findings(), [], "NEGATIVE CONTROL: with the link there is nothing to say");
  rmSync(staged.node);
  assert.deepEqual(findings().map(({ unit }) => unit), [SERVICE]);
  assert.equal(findings()[0].problem, "NODE MISSING");
  assert.ok(findings()[0].detail.includes(staged.node), findings()[0].detail);
});

test("HEY-35: `host:check` names a service whose last run failed, which its active timer does not show", () => {
  const staged = bareHost();
  hostUnitsInstallWithNode(staged.deps);
  const answers: Record<string, string> = { "is-enabled": "enabled", "is-active": "active", "is-failed": "inactive" };
  const failing = (commandArguments: string[]): string => (commandArguments[0] === "is-failed" && commandArguments[1] === SERVICE ? "failed" : answers[commandArguments[0]] ?? "");
  const failed = (systemctl: ManagerCall) => hostUnitDrift({ ...staged.deps, systemctl }).filter(({ problem }) => problem === "UNIT FAILED");
  assert.deepEqual(failed((commandArguments) => answers[commandArguments[0]] ?? ""), [], "NEGATIVE CONTROL: with nothing failed there is nothing to say");
  assert.deepEqual(failed(failing).map(({ unit, manualFix }) => [unit, manualFix]), [[SERVICE, true]]);
  assert.match(failed(failing)[0].detail, /journalctl --user -u a11ign-tmp-prune\.service/);
});

test("an update's upkeep step replaces the installed tunnel's old release script", () => {
  const place = defaultPlace(temporaryDirectory("unit-node-tunnel-"));
  mkdirSync(place.dir, { recursive: true });
  const script = join(place.dir, "release-tunnel.sh");
  writeFileSync(script, "old");
  const seams = { run: () => {}, say: () => {}, settle: () => {} };
  const steps = upkeepSteps({ monitoring: { place, seams } }).filter(({ name }) => name === "the monitoring tunnel's release script");
  assert.deepEqual(hostInstallUnattended({ steps }), []);
  assert.match(readFileSync(script, "utf8"), /SSH_ORIGINAL_COMMAND/);
});

test("an update's upkeep step replaces the installed collector's old rules (HEY-372)", () => {
  const place = defaultPlace(temporaryDirectory("unit-node-monitoring-"));
  mkdirSync(place.dir, { recursive: true });
  mkdirSync(place.unitDir, { recursive: true });
  writeFileSync(join(place.unitDir, "monitoring-vector.service"), collectorUnit({ directory: place.dir, isReceiving: false }));
  writeFileSync(join(place.dir, "vector.yaml"), "old rules");
  const seams = { run: () => {}, say: () => {}, settle: () => {} };
  const steps = upkeepSteps({ monitoring: { place, seams } }).filter(({ name }) => name === "the monitoring rules");
  assert.deepEqual(hostInstallUnattended({ steps }), []);
  assert.equal(readFileSync(join(place.dir, "vector.yaml"), "utf8"), vectorConfig(join(place.dir, "vector-data"), secretPatterns()));
});

test("an update's upkeep step takes the projects' dashboards on a store (HEY-497)", () => {
  const place = defaultPlace(temporaryDirectory("unit-node-dashboards-"));
  mkdirSync(place.dir, { recursive: true });
  mkdirSync(place.unitDir, { recursive: true });
  writeFileSync(join(place.unitDir, "monitoring-vector.service"), "unit");
  writeFileSync(join(place.dir, "compose.yaml"), "compose");
  const rows = { treeFilesOf: () => ["grafana/a.json"], rawFileTextOf: () => JSON.stringify({ uid: "a", title: "A", panels: [] }) };
  const dashboards = { repositories: () => ["example/shop"], files: () => [], code: () => ({ rows, run: () => "" }), say: () => {} };
  const seams = { run: () => {}, say: () => {}, settle: () => {} };
  const steps = upkeepSteps({ monitoring: { place, seams, dashboards } }).filter(({ name }) => name === "the dashboards");
  assert.deepEqual(hostInstallUnattended({ steps }), []);
  assert.ok(existsSync(join(place.dir, "grafana/dashboards/projects/example/shop/a.json")));
});

test("an update's upkeep step applies the release's compose file to a store (HEY-511)", () => {
  const place = defaultPlace(temporaryDirectory("unit-node-store-"));
  mkdirSync(place.dir, { recursive: true });
  mkdirSync(place.unitDir, { recursive: true });
  writeFileSync(join(place.unitDir, "monitoring-vector.service"), "unit");
  writeFileSync(join(place.dir, "compose.yaml"), "old settings");
  const ran: string[] = [];
  const store = { docker: (commandArguments: readonly string[]) => { ran.push(commandArguments.join(" ")); return commandArguments.includes("ps") ? "a\n" : ""; }, say: () => {}, settle: () => {} };
  const seams = { run: () => {}, say: () => {}, settle: () => {} };
  const steps = upkeepSteps({ monitoring: { place, seams, store } }).filter(({ name }) => name === "the store's settings");
  hostInstallUnattended({ steps, err: () => {} });
  assert.ok(ran.some((words) => words.endsWith(`--file ${join(place.dir, "compose.yaml")} up --detach`)), ran.join("\n"));
});

test("an update's upkeep step delivers the release's alert rules to a store (HEY-542)", () => {
  const place = defaultPlace(temporaryDirectory("unit-node-alerts-"));
  mkdirSync(join(place.dir, "grafana/provisioning/alerting"), { recursive: true });
  mkdirSync(place.unitDir, { recursive: true });
  writeFileSync(join(place.unitDir, "monitoring-vector.service"), "unit");
  writeFileSync(join(place.dir, "compose.yaml"), "compose");
  const ran: string[] = [];
  const alerts = { docker: (commandArguments: readonly string[]) => { ran.push(commandArguments.join(" ")); return commandArguments.includes("ps") ? "a\n" : "a grafana running 0"; }, say: () => {}, settle: () => {} };
  const seams = { run: () => {}, say: () => {}, settle: () => {} };
  const steps = upkeepSteps({ monitoring: { place, seams, alerts } }).filter(({ name }) => name === "Grafana's provisioning files");
  assert.deepEqual(hostInstallUnattended({ steps }), []);
  assert.ok(existsSync(join(place.dir, "grafana/provisioning/alerting/collector-memory.yaml")));
  assert.ok(ran.some((words) => words.endsWith("restart grafana")), ran.join("\n"));
});

test("an update's upkeep step delivers a changed data source file to a store (HEY-648)", () => {
  const place = defaultPlace(temporaryDirectory("unit-node-datasources-"));
  mkdirSync(place.dir, { recursive: true });
  mkdirSync(place.unitDir, { recursive: true });
  writeFileSync(join(place.unitDir, "monitoring-vector.service"), "unit");
  writeStoreFiles(place.dir, 1000);
  const installed = join(place.dir, "grafana/provisioning/datasources/datasources.yaml");
  const released = readFileSync(installed, "utf8");
  writeFileSync(installed, "apiVersion: 1\n");
  const alerts = { docker: (commandArguments: readonly string[]) => commandArguments.includes("ps") ? "a\n" : "a grafana running 0", say: () => {}, settle: () => {} };
  const seams = { run: () => {}, say: () => {}, settle: () => {} };
  const steps = upkeepSteps({ monitoring: { place, seams, alerts } }).filter(({ name }) => name === "Grafana's provisioning files");
  assert.deepEqual(hostInstallUnattended({ steps }), []);
  assert.equal(readFileSync(installed, "utf8"), released);
});
