// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every directory and home is a temporary one this file builds, `systemctl` is a stub, and nothing reaches the real `gh` or the host
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// requires: history
/**
 * HEY-35: A SHIPPED UNIT STARTS `%h/.local/bin/node`, AND ON A HOST WHOSE NODE IS ELSEWHERE NOTHING PUT ONE THERE. Every such unit installed, read current, and failed `203/EXEC`, so the `/tmp`
 * janitor had never run. Both installs link the node they run under, and `host:check` says when a unit's node is not there.
 *
 * `host-units-project.ts` is the FIRST of the tool imports: it makes a fixture project the tool's before `host-units.ts` resolves one (#3233).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "../packaging/host-units-project.ts";
import { SHIPPED_DIR, execCommands } from "./shipped-unit-texts-and-declarations.ts";
import { hostInstallUnattended, hostUnitDrift, hostUnitsInstallWithNode, missingUnitNodes, upkeepSteps } from "../host-units.ts";
import { installUnitNode } from "./unit-node.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { parseHostConfig } from "../host/host-config.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { defaultPlace } from "../monitoring/install.ts";
import { secretPatterns } from "../monitoring/journal.ts";
import { serviceText, vectorConfig } from "../monitoring/render.ts";
import type { BareHostOptions, ManagerCall } from "./unit-node.types.ts";

const UNITS = { prefix: "a11ign-", boardReportWorkflow: "board-report.yml", own: [] as string[] };
const SERVICE = "a11ign-tmp-prune.service";

/** A host of temp directories with the tmp-prune pair to install and no `node` anywhere under it; `binDir` declares one outside the home. */
function bareHost({ binDir }: BareHostOptions = {}) {
  const home = realpathSync(temporaryDirectory("unit-node-"));
  const [shippedDirectory, installedDirectory] = [join(home, "host"), join(home, ".config/systemd/user")];
  mkdirSync(shippedDirectory, { recursive: true });
  for (const template of ["tmp-prune.service.in", "tmp-prune.timer.in"]) copyFileSync(join(SHIPPED_DIR, template), join(shippedDirectory, template));
  const declared = JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8")) as Record<string, unknown>;
  const host = parseHostConfig(JSON.stringify({ ...declared, home, binDir: binDir ?? join(home, ".local/bin") }), "unit-node test host.json");
  const said: string[] = [];
  const dependencies = { shippedDir: shippedDirectory, installedDir: installedDirectory, host, units: UNITS, projectUnitsDir: null, declaredKeys: new Set<string>(), git: () => "", systemctl: () => "", out: (line: string) => { said.push(line); } };
  return { home, host, deps: dependencies, said, node: join(home, ".local/bin/node") };
}

/**
 * What systemd would start for the janitor installed under `installedDir`, with `home` as its `%h`.
 * @param home the directory `%h` stands for
 * @param installedDirectory the directory the janitor's unit is installed in
 */
const janitorsNode = (home: string, installedDirectory: string): string =>
  execCommands(readFileSync(join(installedDirectory, SERVICE), "utf8"))[0].split(" ", 1)[0].replace("%h", () => home);

const typeSupportOf = (node: string): string => execFileSync(node, ["-p", "process.features.typescript"], { encoding: "utf8", env: sandboxGitEnvironment() }).trim();

test("HEY-35: a person's install leaves a node, which strips types, where the janitor's ExecStart looks for one", () => {
  const staged = bareHost();
  assert.equal(existsSync(staged.node), false, "POSITIVE CONTROL: this host has none");
  hostUnitsInstallWithNode(staged.deps);
  const started = janitorsNode(staged.home, staged.deps.installedDir);
  assert.equal(started, staged.node, "the unit names the path this is about");
  assert.equal(readlinkSync(staged.node), process.execPath, "the node the install runs under");
  assert.match(typeSupportOf(started), /^(strip|transform)$/);
  assert.ok(staged.said.some((line) => line.includes(`installed ${staged.node} -> ${process.execPath}`)), staged.said.join(""));
});

test("HEY-35: the install an update runs does the same, before it writes and starts the units", () => {
  const staged = bareHost();
  const steps = upkeepSteps(staged.deps).filter(({ name }) => name.startsWith("the units"));
  assert.deepEqual(steps.map(({ name }) => name), ["the units' node", "the units"]);
  assert.deepEqual(hostInstallUnattended({ steps }), []);
  assert.match(typeSupportOf(janitorsNode(staged.home, staged.deps.installedDir)), /^(strip|transform)$/);
});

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
  writeFileSync(join(place.unitDir, "monitoring-vector.service"), serviceText("monitoring-vector.service", { DIR: place.dir, RECEIVE: "", TARGET: "" }));
  writeFileSync(join(place.dir, "vector.yaml"), "old rules");
  const seams = { run: () => {}, say: () => {}, settle: () => {} };
  const steps = upkeepSteps({ monitoring: { place, seams } }).filter(({ name }) => name === "the monitoring rules");
  assert.deepEqual(hostInstallUnattended({ steps }), []);
  assert.equal(readFileSync(join(place.dir, "vector.yaml"), "utf8"), vectorConfig(join(place.dir, "vector-data"), secretPatterns()));
});
