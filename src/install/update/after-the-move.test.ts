// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git runs in a remote this file builds; the dependency installs and the services are stand-ins (`update-fixture.ts`)
import { test } from "node:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { herdrWiring, runUpdate, didUpdate, UpdateRefusal, watchdogWiring } from "../update.ts";
import { currentVersionName } from "../tool-copy/tool-install.ts";
import type { RepairableRow } from "../doctor/doctor-repair.types.ts";
import { stubServices, updateFixture } from "./update-fixture.ts";
import { herdrStatusPath, readHerdrStatus } from "../herdr-upkeep.ts";
import { unitFor } from "../service.ts";
import type { RunResult } from "../service.ts";
import { herdrConfigDirectory } from "../terminal.ts";
import { addRelease } from "../terminal-holder/terminal-release-fixture.ts";
import { statusText } from "../herdr-upkeep/herdr-upkeep-fixture.ts";
import { migrateInstall } from "../tool-copy/tool-migrate.ts";
import { parseHistory, recordHostCheck } from "../host/host-check-history.ts";
import { hostHistoryRows } from "../doctor/doctor-host-history.ts";
import { installed } from "./installed-rig-fixture.ts";
import type { RepairOptions, Work } from "./after-the-move.types.ts";
import assert from "node:assert/strict";

/** herdr's integrations and plugins are kept current at the end of every update, whatever the move did. */
const HERDR_LINES = { newFailures: 0, said: ["reinstalled herdr's claude integration (it was outdated (v8 < v10); now current (v10))"], failed: ["the herdr plugin devswha/herdr-web-ui is at @35bf28fa and `herdr plugin install devswha/herdr-web-ui --ref v0.4.13 -y` failed: no"] };

const entry = (root: string, ref: string | null) => JSON.stringify([{ plugin_id: "devswha.herdr-web-ui", plugin_root: root, source: { kind: "github", owner: "devswha", repo: "herdr-web-ui", ...(ref === null ? {} : { requested_ref: ref }), resolved_commit: "35bf28fa1234" } }]);
const remoteTags = () => `${"a".repeat(40)}\trefs/tags/v0.4.12\n${"b".repeat(40)}\trefs/tags/v0.4.13\n`;

/** Rejects the update's lock: another update is running. */
const held = () => { throw new Error("another atomaut update is running (pid 7)"); };

test("A11-184: update logs what herdr's upkeep changed as it does the plugins' and the conventions', and a failure is an error that fails nothing", () => {
  const rig = installed();
  let ran = 0;
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps({ herdr: () => { ran += 1; return HERDR_LINES; } })), true);
  assert.equal(ran, 1);
  assert.ok(rig.said.includes(`atomaut update: ${HERDR_LINES.said[0]}`));
  assert.deepEqual(rig.errors, [`atomaut update: ${HERDR_LINES.failed[0]}`]);
});

test("A11-287: an update whose herdr upkeep met a new plugin failure exits 1 after the tool moved, and one with a held failure exits 0", async () => {
  const rig = installed();
  const failure = { said: [], failed: ["the herdr plugin devswha/herdr-web-ui is at v0.4.13 and `herdr plugin install` failed (exit 1); herdr said:\nboom"], newFailures: 1 };
  assert.equal(await runUpdate({ version: undefined, channel: "release" }, rig.deps({ herdr: () => failure })), 1);
  assert.equal(currentVersionName(rig.tool), "v0.10.0", "the move of the tool stays applied");
  assert.deepEqual(rig.errors, [`atomaut update: ${failure.failed[0]}`], "and the failure is one error line");
  const held = installed();
  assert.equal(await runUpdate({ version: undefined, channel: "release" }, held.deps({ herdr: () => ({ said: [], failed: [], newFailures: 0 }) })), 0);
  assert.equal(await runUpdate({ version: undefined, channel: "release" }, held.deps({ herdr: () => ({ said: [], failed: ["the terminal service did not restart"], newFailures: 0 }) })), 0, "a failure that is not new does not fail the run");
});

test("A11-184: herdr's upkeep runs when nothing is newer, when the build fails, and while a breaking release drains", () => {
  const quiet = installed();
  didUpdate({ version: undefined, channel: "release" }, quiet.deps());
  let ran = 0;
  const count = () => { ran += 1; return { said: [], failed: [], newFailures: 0 }; };
  didUpdate({ version: undefined, channel: "release" }, quiet.deps({ herdr: count }));
  assert.equal(ran, 1, "nothing newer");
  const broken = installed();
  broken.state.failBuild = true;
  assert.throws(() => didUpdate({ version: undefined, channel: "release" }, broken.deps({ herdr: count })), /building it failed/);
  assert.equal(ran, 2, "a failed build");
  const draining = updateFixture({ states: { instance: "running" }, live: 0 });
  draining.release("0.1.0");
  didUpdate({ version: undefined, channel: "release" }, draining.deps());
  draining.runFromVersion("v0.1.0");
  draining.release("0.2.0", { summary: "Breaking: the queue file moves" });
  draining.state.live = 2;
  assert.equal(didUpdate({ version: undefined, channel: "release" }, draining.deps({ herdr: count })), false, "the breaking release waits on the live runs");
  assert.equal(ran, 3, "a drain");
});

test("A11-184: the production wiring moves the web UI, rewrites the terminal's unit from the new plugin_root, restarts only the terminal, and records the newest versions", () => {
  const rig = updateFixture({ states: { instance: "running", ui: "running" } });
  rig.release("0.1.0");
  const stub = stubServices(rig.home);
  const plugins = join(herdrConfigDirectory(stub.services.env, rig.home), "plugins.json");
  stub.files.set(plugins, entry("/h/herdr/plugins/old", null));
  stub.files.set("/opt/bin/bun", "");
  const calls: string[] = [];
  const services = { ...stub.services, run: (file: string, arguments_: string[]): RunResult => { calls.push([file, ...arguments_].join(" ")); return { status: 0, stdout: arguments_[1] === "is-active" ? "active\n" : "", stderr: "" }; } };
  const unit = unitFor("terminal", services);
  stub.files.set(unit.path, "the old unit");
  assert.match(unit.text, /\/h\/herdr\/plugins\/old/);
  const herdr = (arguments_: string[], environment?: Record<string, string | undefined>): RunResult => {
    calls.push(`herdr ${arguments_.join(" ")}${environment?.PATH === undefined ? "" : ` [PATH ${environment.PATH}]`}`);
    if (arguments_[0] === "plugin") {
      stub.files.set(plugins, entry("/h/herdr/plugins/new", arguments_[arguments_.indexOf("--ref") + 1]));
      for (const folder of ["node_modules", "dist"]) stub.files.set(`/h/herdr/plugins/new/${folder}`, "");
    }
    return { status: 0, stdout: "", stderr: "" };
  };
  const wiring = herdrWiring({ version: "0.9.5" }, services, { herdr, remoteTags });
  didUpdate({ version: undefined, channel: "release" }, rig.deps({ ...wiring }));
  assert.ok(rig.said.includes("atomaut update: moved the herdr plugin devswha/herdr-web-ui from @35bf28fa to v0.4.13"), rig.said.join("\n"));
  assert.ok(rig.said.includes("atomaut update: restarted the terminal service so it runs herdr web ui v0.4.13"));
  assert.ok(calls.includes("herdr plugin install devswha/herdr-web-ui --ref v0.4.13 -y [PATH /opt/bin:/opt/bin:/usr/bin]"), calls.join("\n"));
  assert.match(stub.files.get(unit.path) ?? "", /\/h\/herdr\/plugins\/new/, "the unit names the plugin_root that is installed now");
  assert.ok(calls.includes("systemctl --user daemon-reload") && calls.includes("systemctl --user restart atomaut-terminal.service"));
  assert.deepEqual(calls.filter((call) => /restart|stop|kill/.test(call) && !call.includes("atomaut-terminal")), [], "herdr, the instance and the ui are not restarted by upkeep");
  const status = readHerdrStatus(herdrStatusPath(services.env, rig.home));
  assert.deepEqual(status.kind === "status" ? [status.status.herdr, status.status.plugins] : status, [{ newest: "0.9.5" }, [{ repo: "devswha/herdr-web-ui", newest: "v0.4.13" }]]);
});

/**
 * A machine whose web terminal is a current release with no `node_modules` and no `dist`, on the unit the source supervisor had: `update` as this machine runs it, with its real herdr wiring and unit
 * migration, the release on disk and everything else stubbed. `seen` holds what the runs did to herdr, to the service manager and to the terminal's unit.
 */
function releasedTerminal() {
  const rig = updateFixture({ states: { terminal: "running" } });
  rig.release("0.1.0");
  const plugin = temporaryDirectory("update-plugin-");
  addRelease(plugin, "0.5.16-aaaa");
  const environment = { ...rig.services.env, ATOMAUT_HOME: rig.env.ATOMAUT_HOME };
  rig.files.set("/opt/bin/bun", "");
  rig.files.set(join(herdrConfigDirectory(environment, rig.home), "plugins.json"), JSON.stringify([{ plugin_id: "devswha.ovis", plugin_root: plugin, source: { owner: "devswha", repo: "herdr-web-ui", requested_ref: "v0.4.13" } }]));
  const seen = { herdr: [] as string[], actions: [] as string[], manager: [] as string[], unitWrites: [] as string[] };
  const unitPath = join(rig.home, ".config", "systemd", "user", "atomaut-terminal.service");
  const services = {
    ...rig.services, env: environment,
    exists: (path: string) => rig.files.has(path) || existsSync(path),
    write: (path: string, text: string) => { if (path === unitPath) seen.unitWrites.push(text); rig.files.set(path, text); },
    run: (file: string, arguments_: string[]): RunResult => { seen.manager.push([file, ...arguments_].join(" ")); return { status: 0, stdout: arguments_[1] === "is-active" ? "active\n" : "", stderr: "" }; },
  };
  rig.files.set(unitPath, "the unit that ran server/supervisor.ts");
  const herdr = (arguments_: string[]): RunResult => { seen.herdr.push(arguments_.join(" ")); return { status: 0, stdout: statusText("current (v10)", "current (v8)"), stderr: "" }; };
  const pluginAction = (_root: string, arguments_: readonly string[]): RunResult => { seen.actions.push(arguments_.join(" ")); return { status: 0, stdout: "", stderr: "" }; };
  const wiring = herdrWiring({ version: "0.9.5" }, services, { herdr, pluginAction, remoteTags: () => `${"b".repeat(40)}\trefs/tags/v0.4.13\n` });
  const migrate = () => migrateInstall({ oldRoot: rig.checkout, tool: rig.tool, home: rig.home, env: environment, services, hostPath: rig.hostPath, binDir: rig.binDir, warn: (line) => { rig.errors.push(line); } });
  const run = () => didUpdate({ version: undefined, channel: "release" }, rig.deps({ ...wiring, migrate }));
  return { rig, run, seen, unitPath };
}

test("HEY-78: two updates in a row on a machine with a current release make no new plugin copy and do not rewrite the terminal's unit", () => {
  const { rig, run, seen } = releasedTerminal();
  run();
  const staged = join(rig.home, ".atomaut", "terminal", "releases", "0.5.16-aaaa");
  assert.equal(seen.unitWrites.length, 1, "the first run moves the unit off the source supervisor");
  assert.ok(seen.unitWrites[0].includes(`ExecStart="${staged}/bin/ovis-launcher" "${staged}/ovis-server" "launch-plan"`), seen.unitWrites[0]);
  assert.equal(existsSync(join(staged, "ovis-server")), true, "the release it names is there");
  assert.ok(seen.manager.includes("systemctl --user try-restart atomaut-terminal.service"), "and the running terminal is restarted onto it");
  const restarted = seen.manager.indexOf("systemctl --user try-restart atomaut-terminal.service");
  assert.equal(seen.manager[restarted - 1], "systemctl --user reset-failed atomaut-terminal.service", "its failures forgotten first, so that its restart limit does not refuse it (HEY-296)");
  seen.manager.length = 0;
  rig.runFromVersion("v0.1.0");
  run();
  run();
  assert.equal(seen.unitWrites.length, 1, "no later run writes it");
  assert.deepEqual(seen.manager.filter((call) => call.includes("restart") && call.includes("terminal")), []);
  assert.deepEqual([seen.herdr.filter((call) => call.startsWith("plugin")), seen.actions], [[], []], "no install of either kind");
  assert.deepEqual(rig.errors, []);
});

test("HEY-78: a release that cannot be copied is said, and leaves the terminal's unit naming what is there", () => {
  const { rig, run, seen, unitPath } = releasedTerminal();
  mkdirSync(join(rig.home, ".atomaut", "terminal"), { recursive: true });
  writeFileSync(join(rig.home, ".atomaut", "terminal", "releases"), "a file where the copies go");
  run();
  assert.equal(rig.files.get(unitPath), "the unit that ran server/supervisor.ts");
  assert.deepEqual(seen.unitWrites, []);
  assert.match(rig.errors.join("\n"), /^atomaut update: atomaut-terminal.service was not rewritten: /);
});

test("the update registers the watchdog service on a machine that runs the instance and has none, and says so", () => {
  const rig = updateFixture();
  rig.release("0.1.0");
  const stub = stubServices(rig.home);
  const calls: string[] = [];
  stub.files.set(unitFor("instance", stub.services).path, "the instance's unit");
  const services = { ...stub.services, run: (file: string, arguments_: string[]): RunResult => { calls.push([file, ...arguments_].join(" ")); return { status: 0, stdout: arguments_[1] === "is-active" ? "active\n" : "", stderr: "" }; } };
  didUpdate({ version: undefined, channel: "release" }, rig.deps({ ...watchdogWiring(services) }));
  assert.ok(rig.said.includes("atomaut update: registered the watchdog service, which restarts the instance when it stalls: `atomaut stop watchdog` turns it off"), rig.said.join("\n"));
  assert.ok(stub.files.has(unitFor("watchdog", services).path), "the timer is written");
  assert.ok(calls.includes("systemctl --user enable atomaut-watchdog.timer") && calls.includes("systemctl --user restart atomaut-watchdog.timer"), calls.join("\n"));
});

test("the update leaves the watchdog alone where it is registered (a person's stop of it stays a stop), and where there is no instance service to watch", () => {
  const registered = stubServices(temporaryDirectory("watchdog-wiring-"));
  registered.files.set(unitFor("instance", registered.services).path, "x");
  registered.files.set(unitFor("watchdog", registered.services).path, "x");
  assert.deepEqual(watchdogWiring(registered.services).watchdog(), { said: [], failed: [] });
  assert.deepEqual(registered.calls.filter((call) => /enable|restart/.test(call)), [], "a registered watchdog is not enabled or restarted");
  const alone = stubServices(temporaryDirectory("watchdog-wiring-"));
  assert.deepEqual(watchdogWiring(alone.services).watchdog(), { said: [], failed: [] });
  assert.equal(alone.files.has(unitFor("watchdog", alone.services).path), false, "a machine with no instance service gets no watchdog");
});

test("a watchdog that cannot be registered is said as an error with the command that does it, and fails nothing", () => {
  const stub = stubServices(temporaryDirectory("watchdog-wiring-"));
  stub.files.set(unitFor("instance", stub.services).path, "x");
  const refusing = { ...stub.services, run: (): RunResult => ({ status: 1, stdout: "", stderr: "Failed to connect to bus" }) };
  const { said, failed } = watchdogWiring(refusing).watchdog();
  assert.deepEqual(said, []);
  assert.match(failed[0]!, /^the watchdog service could not be registered: .*Failed to connect to bus\. Run `atomaut start watchdog`$/);
});

/**
 * A row that failed, and whose repair records `name` in `ran` and answers ok, or not ok when it `fails`. The update runs the repair each failing doctor row carries, as `doctor --fix` does, with the update's own rules.
 * @param ran the list the repair's name is pushed to when it runs
 * @param name the row's name, which the repair records
 * @param options the switches of the fixture's repair
 * @param options.fails whether the repair answers not ok
 * @param options.runs the run mode the repair declares, when it has one
 */
const repairRow = (ran: string[], name: string, { fails = false, runs }: RepairOptions = {}): RepairableRow => ({
  name, ok: false,
  repair: { says: `fix ${name}`, ...(runs === undefined ? {} : { runs }), run: () => { ran.push(name); return Promise.resolve({ ok: !fails, line: fails ? `${name} broke` : `${name} done` }); } },
});

/** An install already at the newest release, so an update moves nothing. */
function atNewest() {
  const rig = installed();
  didUpdate({ version: undefined, channel: "release" }, rig.deps());
  rig.said.length = 0;
  return rig;
}

const reading = (rows: readonly RepairableRow[], read?: Work) => ({ diagnose: () => { read?.(); return Promise.resolve(rows); }, runsLive: () => false });

test("A11-500: the update runs the doctor repairs after its keep steps, skips access and frozen rows and rows that would run the update again, and a failing repair does not fail the update", async () => {
  const rig = atNewest();
  const order: string[] = [];
  const ran: string[] = [];
  const rows: RepairableRow[] = [
    repairRow(ran, "instance service"),
    { name: "chromium", ok: false, repair: { item: "access", says: "install the libraries as root" } },
    { name: "herdr version", ok: true, warning: true, repair: { item: "frozen", says: "move herdr to its pin" } },
    repairRow(ran, "update lag", { runs: "update" }),
    repairRow(ran, "flake log", { fails: true }),
    repairRow(ran, "terminal answering", { runs: "start" }),
    repairRow(ran, "watchdog service"),
  ];
  const dependencies = rig.deps({
    watchdog: () => { order.push("watchdog"); return { said: [], failed: [] }; },
    repair: reading(rows, () => { order.push("diagnose"); }),
  });
  const lock = (work: Work) => { order.push("lock"); work(); order.push("unlock"); };
  assert.equal(await runUpdate({ version: undefined, channel: "release" }, dependencies, lock), 0, "a repair that fails does not fail the update");
  assert.deepEqual(order, ["lock", "watchdog", "unlock", "diagnose"], "the rows are read after the keep steps, once the lock is released");
  assert.deepEqual(ran, ["instance service", "flake log", "watchdog service"], "only the rows the update may repair run, and the one after a failure still runs");
  assert.deepEqual(rig.said.slice(-7), [
    "atomaut update: repaired instance service: instance service done",
    "atomaut update: left for a person (access): chromium: install the libraries as root",
    "atomaut update: left for a person (frozen): herdr version: move herdr to its pin",
    "atomaut update: left to the update that is running now: update lag: fix update lag",
    "atomaut update: could not repair flake log: flake log broke",
    "atomaut update: left as it is by the update, since a service that is not running may be a person's choice (`atomaut stop`, an onboard opt-out); `atomaut doctor --fix` starts it: terminal answering: fix terminal answering",
    "atomaut update: repaired watchdog service: watchdog service done",
  ]);
  assert.deepEqual(rig.errors, []);
});

test("A11-500: the repairs run after a refused update too", async () => {
  const rig = atNewest();
  const ran: string[] = [];
  const dependencies = rig.deps({ repair: reading([repairRow(ran, "instance service")]) });
  await assert.rejects(runUpdate({ version: "v9.9.9", channel: "release" }, dependencies), /v9\.9\.9 is not a release it holds/);
  assert.deepEqual(ran, ["instance service"], "the move was refused, and the machine is still repaired");
});

test("A11-500: an update that moved current leaves the repairs to the next update, which runs the new release", async () => {
  const rig = installed();
  const ran: string[] = [];
  const dependencies = rig.deps({ repair: reading([repairRow(ran, "ui answering")]) });
  assert.equal(await runUpdate({ version: undefined, channel: "release" }, dependencies), 0);
  assert.equal(currentVersionName(rig.tool), "v0.10.0");
  assert.deepEqual(ran, [], "the code running is v0.1.0's, whose own `start` the guard refuses, and the services it just restarted may not answer yet");
  assert.equal(rig.said.at(-1), "atomaut update: the doctor's repairs wait for the next update, which runs v0.10.0: this one runs the release it moved from");
});

test("A11-500: an update refused its lock runs no repair, since another update is moving the tool", async () => {
  const rig = atNewest();
  const ran: string[] = [];
  const dependencies = rig.deps({ repair: reading([repairRow(ran, "instance service")]) });
  await assert.rejects(runUpdate({ version: undefined, channel: "release" }, dependencies, held), /another atomaut update is running/);
  assert.deepEqual(ran, []);
});

test("A11-500: doctor rows that cannot be read are one error line, and fail nothing", async () => {
  const rig = atNewest();
  const unreadable = rig.deps({ repair: { diagnose: () => Promise.reject(new Error("the host file is not JSON\nat line 3")), runsLive: () => false } });
  assert.equal(await runUpdate({ version: undefined, channel: "release" }, unreadable), 0);
  assert.deepEqual(rig.errors, ["atomaut update: the doctor's repairs stopped: the host file is not JSON"]);
});

const HOST_CHECK = [
  { unit: "a11ign-work-tick.timer", problem: "NOT ENABLED" }, { unit: "a11ign-board-report.service", problem: "PROGRAM MISSING" }, { unit: "a11ign-tmp-prune.service", problem: "DIVERGED" },
];
const HOST_CHECK_SAYS = JSON.stringify({ asked: true, findings: HOST_CHECK.map((finding) => ({ ...finding, detail: "prose" })), notes: [] });

/** HEY-37: an install at v0.327.2 with v0.327.3 cut since, its update keeping the history with a `host:check` that prints `stdout` and exits `status`, and the order the host install and that run happened in. */
function keepingHistory(stdout = HOST_CHECK_SAYS, status = 0) {
  const rig = updateFixture();
  rig.release("0.327.2");
  didUpdate({ version: "v0.327.2", channel: "release" }, rig.deps());
  rig.runFromVersion("v0.327.2");
  rig.release("0.327.3");
  rig.said.length = 0;
  const path = join(rig.home, ".atomaut", "host-check-history.jsonl");
  const order: string[] = [];
  const run = () => { order.push(`host:check of ${currentVersionName(rig.tool)}`); return { status, stdout, stderr: "" }; };
  const dependencies = (over: Parameters<typeof rig.deps>[0] = {}) => rig.deps({
    hostInstall: () => { order.push("host:install"); return { said: [], failed: [] }; },
    hostCheckHistory: (move) => recordHostCheck({ tool: rig.tool, path, move }, { run, now: () => rig.state.now }),
    ...over,
  });
  const history = () => (existsSync(path) ? parseHistory(readFileSync(path, "utf8")) : []);
  return { rig, deps: dependencies, history, order, path };
}

test("HEY-37: an update that moves the release adds one reading, taken from the new release after the host install, with every finding", () => {
  const { rig, deps, history, order, path } = keepingHistory();
  assert.equal(didUpdate({ version: undefined, channel: "release" }, deps()), true);
  assert.deepEqual(history(), [{ at: rig.state.now, from: "v0.327.2", to: "v0.327.3", reading: { ok: true, findings: HOST_CHECK } }]);
  assert.deepEqual(order, ["host:install", "host:check of v0.327.3"]);
  assert.ok(rig.said.includes(`atomaut update: host check history: kept 3 findings for v0.327.3 in ${path}`));
});

test("HEY-37: an update that finds nothing newer, a drain and a refused move add no entry", () => {
  const nothing = keepingHistory();
  didUpdate({ version: "v0.327.2", channel: "release" }, nothing.deps());
  const drained = keepingHistory();
  drained.rig.release("0.327.4", { summary: "Breaking: a run cannot resume" });
  drained.rig.state.live = 1;
  assert.equal(didUpdate({ version: undefined, channel: "release" }, drained.deps({ state: () => "running" })), false);
  const refused = keepingHistory();
  refused.rig.state.failBuild = true;
  assert.throws(() => didUpdate({ version: undefined, channel: "release" }, refused.deps()), UpdateRefusal);
  const cases = Object.entries({ nothing, drained, refused });
  for (const [label, { history, order }] of cases) {
    assert.deepEqual([history(), order], [[], ["host:install"]], label);
  }
});

test("HEY-37: a host:check that gives no reading after a move is an entry that says it failed", () => {
  const { deps, history } = keepingHistory("Error: no project\n", 1);
  didUpdate({ version: undefined, channel: "release" }, deps());
  assert.deepEqual(history().map(({ to, reading }) => [to, reading]), [["v0.327.3", { ok: false, why: "host:check exited 1 without a report" }]]);
});

test("HEY-37: a move whose status write then throws keeps no reading, since moveTool answered nothing, and the next move's entry shows the gap", () => {
  const { rig, deps, history, path } = keepingHistory();
  didUpdate({ version: undefined, channel: "release" }, deps());
  rig.release("0.327.4");
  assert.throws(() => didUpdate({ version: undefined, channel: "release" }, deps({ status: { write: () => { throw new Error("EACCES: status"); } } })), /EACCES: status/);
  assert.equal(currentVersionName(rig.tool), "v0.327.4");
  assert.deepEqual(history().map(({ to }) => to), ["v0.327.3"]);
  rig.release("0.327.5");
  didUpdate({ version: undefined, channel: "release" }, deps());
  const [row] = hostHistoryRows(readFileSync(path, "utf8"), rig.state.now, path);
  assert.deepEqual([row?.name, row?.ok], ["host-check history", false]);
  assert.match(row?.detail ?? "", /a move from v0\.327\.3 to v0\.327\.4 left no entry/);
});

test("HEY-37: a history that cannot be written is one error line in the update's log, and fails nothing", () => {
  const { rig, deps, path } = keepingHistory();
  mkdirSync(path);
  assert.equal(didUpdate({ version: undefined, channel: "release" }, deps()), true);
  assert.equal(rig.errors.length, 1);
  assert.match(rig.errors[0] ?? "", /atomaut update: host check history: the reading for v0\.327\.3 was not kept/);
});
