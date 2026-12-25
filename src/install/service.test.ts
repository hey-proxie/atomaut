// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `launchctl` and `systemctl` are a recording stand-in, and every unit is written into a temporary HOME
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { COMMANDS } from "../commands.ts";
import { updatesOffPath } from "./update/update-safety.ts";
import { activeForMs, areUpdatesOff, main, registerService, serviceState, serviceStateAsync, startService, stopService, unitFor, unitProblem, type ServiceDeps } from "./service.ts";
import { done, absent, withTerminal, dependencies } from "./service/service-rig-fixture.ts";
import type { Answer } from "./service/service-rig-fixture.types.ts";

test("start ui writes a unit that runs ticket:ui, and start instance one that runs ticket:serve", async () => {
  const { deps: serviceDeps, files } = dependencies("linux");
  const ui = await startService("ui", serviceDeps);
  assert.equal(ui.id, "atomaut-ui.service");
  assert.match(files.get(ui.path) ?? "", /^ExecStart="\/opt\/node\/bin\/node" "\/opt\/agent-org\/src\/bin\.ts" "ticket:ui" "--no-open"$/m);
  assert.match(files.get((await startService("instance", serviceDeps)).path) ?? "", /"ticket:serve" "--no-open"$/m);
});

test("start writes the unit and enables and starts it; status reads running; stop disables it", async () => {
  const { deps: serviceDeps, files, calls } = dependencies("linux", { answers: { "systemctl --user": (args) => done(args[1] === "is-active" ? "active\n" : "") } });
  await startService("instance", serviceDeps);
  assert.ok(files.has(unitFor("instance", serviceDeps).path));
  assert.deepEqual(calls, ["systemctl --user daemon-reload", "systemctl --user enable atomaut-instance.service", "systemctl --user reset-failed atomaut-instance.service", "systemctl --user restart atomaut-instance.service"]);
  assert.equal(serviceState("instance", serviceDeps), "running");
  calls.length = 0;
  await stopService("instance", serviceDeps);
  assert.deepEqual(calls, ["systemctl --user disable --now atomaut-instance.service"]);
});

test("on launchd, start boots a loaded agent out before bootstrapping the new plist", async () => {
  const prints = [done("state = running\n"), absent];
  const { deps: serviceDeps, calls } = dependencies("darwin", { answers: { "launchctl print": () => prints.shift() ?? done("state = running\n") }, overrides: { pause: () => {} } });
  await startService("instance", serviceDeps);
  assert.deepEqual(calls, [
    "launchctl enable gui/501/io.github.atomaut.instance", "launchctl print gui/501/io.github.atomaut.instance",
    "launchctl bootout gui/501/io.github.atomaut.instance", "launchctl print gui/501/io.github.atomaut.instance",
    `launchctl bootstrap gui/501 ${unitFor("instance", serviceDeps).path}`,
  ]);
  assert.equal(serviceState("instance", serviceDeps), "running");
});

test("status tells registered-and-stopped from not registered, and exits 3 for both", async () => {
  const { deps: serviceDeps, files } = dependencies("darwin", { answers: { "launchctl print": () => absent } });
  const lines: string[] = [];
  const out = { log: (line: string) => lines.push(line), error: (line: string) => lines.push(line) };
  assert.equal(await main(["status"], serviceDeps, { out }), 3);
  files.set(unitFor("instance", serviceDeps).path, "");
  assert.equal(await main(["status", "instance"], serviceDeps, { out }), 3);
  assert.deepEqual(lines, ["instance: not registered (launchd io.github.atomaut.instance)", "instance: stopped (launchd io.github.atomaut.instance)"]);
});

test("start refuses without a host file, and an unknown service or platform, with exit 2", async () => {
  const { deps: serviceDeps, files, home } = dependencies("linux");
  files.delete(join(home, ".atomaut", "host.json"));
  const errors: string[] = [];
  const out = { log: () => {}, error: (line: string) => errors.push(line) };
  assert.equal(await main(["start"], serviceDeps, { out }), 2);
  assert.equal(await main(["start", "board"], serviceDeps, { out }), 2);
  assert.equal(await main(["status"], { ...serviceDeps, platform: "win32" }, { out }), 2);
  assert.match(errors[0], /Run `atomaut onboard` first/);
  assert.match(errors[1], /`board` is not a service/);
  assert.match(errors[2], /this machine is win32/);
});

/**
 * `deps` over real files in its temporary home, which a start and a stop of the auto-update write and delete.
 * @param platform the service manager the machine runs
 * @param answers what its calls answer, by the program and its first argument
 */
function onDisk(platform: NodeJS.Platform = "linux", answers: Record<string, Answer> = {}) {
  const made = dependencies(platform, { answers: answers, overrides: {
    exists: existsSync, read: (path) => (existsSync(path) ? readFileSync(path, "utf8") : null),
    write: (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); },
  } });
  made.deps.write(join(made.home, ".atomaut", "host.json"), "{}");
  return made;
}

test("start, stop and status take the terminal by name", async () => {
  const { deps: serviceDeps, calls } = withTerminal("linux", { host: {}, answers: { "systemctl --user": (args) => done(args[1] === "is-active" ? "active\n" : "") } });
  const lines: string[] = [];
  const out = { log: (line: string) => lines.push(line), error: (line: string) => lines.push(line) };
  assert.equal(await main(["start", "terminal"], serviceDeps, { out }), 0);
  assert.ok(calls.includes("systemctl --user restart atomaut-terminal.service"));
  assert.equal(await main(["status", "terminal"], serviceDeps, { out }), 0);
  assert.equal(await main(["stop", "terminal"], serviceDeps, { out }), 0);
  assert.ok(calls.includes("systemctl --user disable --now atomaut-terminal.service"));
  assert.match(lines[1], /^terminal: running \(systemd atomaut-terminal.service\)$/);
});

test("auto-update on systemd is a timer that fires every ten minutes; start writes it and enables the timer", async () => {
  const { deps: serviceDeps, calls } = dependencies("linux");
  const unit = await startService("auto-update", serviceDeps);
  assert.equal(unit.id, "atomaut-auto-update.timer");
  assert.match(unit.text, /^OnCalendar=\*:0\/10$/m);
  assert.match(unit.text, /^RandomizedDelaySec=60$/m);
  assert.deepEqual(calls, ["systemctl --user daemon-reload", "systemctl --user enable atomaut-auto-update.timer", "systemctl --user reset-failed atomaut-auto-update.timer", "systemctl --user restart atomaut-auto-update.timer"]);
});

test("auto-update on systemd: the timer names its oneshot service, which runs the update command with the host file", async () => {
  const { deps: serviceDeps, files, home } = dependencies("linux");
  const unit = await startService("auto-update", serviceDeps);
  assert.match(unit.text, /^Unit=atomaut-auto-update.service$/m);
  assert.match(unit.text, /^WantedBy=timers\.target$/m);
  const service = files.get(join(home, ".config", "systemd", "user", "atomaut-auto-update.service")) ?? "";
  assert.match(service, /^Type=oneshot$/m);
  assert.match(service, /^ExecStart="\/opt\/node\/bin\/node" "\/opt\/agent-org\/src\/bin\.ts" "update"$/m);
  assert.match(service, /^Environment="ATOMAUT_HOST=/m);
});

test("auto-update follows main when the update-channel file says so, and on launchd runs every ten minutes, not at load", () => {
  const linux = dependencies("linux");
  linux.files.set(join(linux.home, ".atomaut", "update-channel"), "main\n");
  assert.match(unitFor("auto-update", linux.deps).companion?.text ?? "", /"update" "--channel" "main"$/m);
  const { deps: serviceDeps, files, home } = dependencies("darwin", { answers: { "launchctl print": () => done("state = not running\n") } });
  files.set(join(home, ".atomaut", "update-channel"), "nonsense");
  const plist = unitFor("auto-update", serviceDeps);
  assert.match(plist.text, /<key>StartInterval<\/key>\n {2}<integer>600<\/integer>\n {2}<key>RunAtLoad<\/key>\n {2}<false\/>/);
  assert.doesNotMatch(plist.text, /KeepAlive|--channel/);
  files.set(plist.path, plist.text);
  assert.equal(serviceState("auto-update", serviceDeps), "running", "a loaded interval job is between runs, not stopped");
});

test("HEY-280: stop auto-update marks updates as off on purpose, and start removes the mark", async () => {
  const { deps: serviceDeps, calls, home } = onDisk();
  const mark = updatesOffPath(serviceDeps.env, home);
  await startService("auto-update", serviceDeps);
  calls.length = 0;
  await stopService("auto-update", serviceDeps);
  assert.deepEqual(calls, ["systemctl --user disable --now atomaut-auto-update.timer"]);
  assert.deepEqual([existsSync(mark), areUpdatesOff(serviceDeps)], [true, true]);
  await startService("auto-update", serviceDeps);
  assert.deepEqual([existsSync(mark), areUpdatesOff(serviceDeps)], [false, false]);
});

test("HEY-280: stop auto-update on a machine that has none marks it and says so, and every other service is still refused", async () => {
  const { deps: serviceDeps, calls, home } = onDisk();
  const said: string[] = [];
  const out = { log: (line: string) => said.push(line), error: (line: string) => said.push(line) };
  assert.equal(await main(["stop", "auto-update"], serviceDeps, { out }), 0);
  assert.deepEqual(said, ["the auto-update service is not registered; it is marked as off on purpose until `atomaut start auto-update`"]);
  assert.deepEqual([existsSync(updatesOffPath(serviceDeps.env, home)), calls], [true, []]);
  await assert.rejects(stopService("watchdog", serviceDeps), /the watchdog service is not registered/);
});

test("HEY-280: stop auto-update stops a timer that still has its old name, and a mark is not written when that fails", async () => {
  const { deps: serviceDeps, calls, home } = onDisk();
  serviceDeps.write(join(home, ".config", "systemd", "user", "agent-org-auto-update.timer"), "[Timer]\n");
  const refusing: ServiceDeps = { ...serviceDeps, run: () => ({ status: 1, stdout: "", stderr: "Failed to connect to bus" }) };
  await assert.rejects(stopService("auto-update", refusing), /disable --now agent-org-auto-update\.timer failed: Failed to connect to bus/);
  assert.equal(existsSync(updatesOffPath(serviceDeps.env, home)), false);
  await stopService("auto-update", serviceDeps);
  assert.deepEqual(calls, ["systemctl --user disable --now agent-org-auto-update.timer"]);
  assert.equal(existsSync(updatesOffPath(serviceDeps.env, home)), true);
});

test("HEY-280: updates that still run are not off, whatever the mark says", () => {
  const { deps: serviceDeps, home } = onDisk("linux", { "systemctl --user": () => done("active\n") });
  serviceDeps.write(updatesOffPath(serviceDeps.env, home), "off\n");
  assert.equal(areUpdatesOff(serviceDeps), true);
  serviceDeps.write(join(home, ".config", "systemd", "user", "agent-org-auto-update.timer"), "[Timer]\n");
  assert.equal(areUpdatesOff(serviceDeps), false);
});

test("HEY-280: stop auto-update on launchd unloads and disables a job that still has its old name", async () => {
  const { deps: serviceDeps, calls, home } = onDisk("darwin");
  serviceDeps.write(join(home, "Library", "LaunchAgents", "io.github.agent-org.auto-update.plist"), "<plist/>\n");
  await stopService("auto-update", serviceDeps);
  assert.deepEqual(calls, ["launchctl bootout gui/501/io.github.agent-org.auto-update", "launchctl disable gui/501/io.github.agent-org.auto-update"]);
  assert.equal(existsSync(updatesOffPath(serviceDeps.env, home)), true);
});

test("HEY-280: updates are off when a person disabled the timer, and not while a rename is unfinished", () => {
  const disabled = onDisk("linux", { "systemctl --user": () => done("disabled\n") });
  assert.equal(areUpdatesOff(disabled.deps), false, "no timer is registered, and nothing says a person chose that");
  disabled.deps.write(unitFor("auto-update", disabled.deps).path, "[Timer]\n");
  assert.equal(areUpdatesOff(disabled.deps), true);
  disabled.deps.write(join(disabled.home, ".config", "systemd", "user", "agent-org-auto-update.service"), "[Service]\n");
  assert.equal(areUpdatesOff(disabled.deps), false);
  const mac = onDisk("darwin", { "launchctl print": () => absent, "launchctl print-disabled": () => done('\t"io.github.atomaut.auto-update" => disabled\n') });
  mac.deps.write(unitFor("auto-update", mac.deps).path, "<plist/>\n");
  assert.equal(areUpdatesOff(mac.deps), true);
});

test("the watchdog on systemd is a timer that fires every minute, on the minute, and not a catch-up; its oneshot service runs ticket:watchdog and is ended by systemd if it hangs", async () => {
  const { deps: serviceDeps, files, home, calls } = dependencies("linux");
  const unit = await startService("watchdog", serviceDeps);
  assert.equal(unit.id, "atomaut-watchdog.timer");
  for (const line of [/^OnCalendar=minutely$/m, /^Persistent=false$/m, /^Unit=atomaut-watchdog.service$/m]) assert.match(unit.text, line);
  assert.deepEqual(calls, ["systemctl --user daemon-reload", "systemctl --user enable atomaut-watchdog.timer", "systemctl --user reset-failed atomaut-watchdog.timer", "systemctl --user restart atomaut-watchdog.timer"]);
  const service = files.get(join(home, ".config", "systemd", "user", "atomaut-watchdog.service")) ?? "";
  const wanted = [/^Type=oneshot$/m, /^TimeoutStartSec=90$/m, /^ExecStart="\/opt\/node\/bin\/node" "\/opt\/agent-org\/src\/bin\.ts" "ticket:watchdog"$/m, /^Environment="ATOMAUT_HOST=/m];
  for (const line of wanted) assert.match(service, line);
});

test("the watchdog on launchd is an interval job of 60 s that does not run at load, and the auto-update timer is unchanged by it", () => {
  const { deps: serviceDeps } = dependencies("darwin");
  assert.match(unitFor("watchdog", serviceDeps).text, /<key>StartInterval<\/key>\n {2}<integer>60<\/integer>\n {2}<key>RunAtLoad<\/key>\n {2}<false\/>/);
  const linux = dependencies("linux").deps;
  assert.match(unitFor("auto-update", linux).text, /^OnCalendar=\*:0\/10$/m);
  assert.doesNotMatch(unitFor("auto-update", linux).companion?.text ?? "", /TimeoutStartSec/);
});

test("a version without the watchdog's command refuses the service by name, and registerService writes both units, enables and restarts the timer without any exposure", () => {
  const commands = { ...COMMANDS } as Record<string, string>;
  delete commands["ticket:watchdog"];
  assert.throws(() => unitFor("watchdog", dependencies("linux", { answers: {}, overrides: { commands } }).deps), /runs `atomaut ticket:watchdog`, which this version of atomaut does not have/);
  const { deps: serviceDeps, files, calls, home } = dependencies("linux");
  registerService("watchdog", serviceDeps);
  assert.ok(files.has(join(home, ".config", "systemd", "user", "atomaut-watchdog.timer")) && files.has(join(home, ".config", "systemd", "user", "atomaut-watchdog.service")));
  assert.deepEqual(calls, ["systemctl --user daemon-reload", "systemctl --user enable atomaut-watchdog.timer", "systemctl --user reset-failed atomaut-watchdog.timer", "systemctl --user restart atomaut-watchdog.timer"]);
});

test("activeForMs is how long the instance's unit has been active against the machine's uptime, and null for a unit that is not running", () => {
  const running = dependencies("linux", { answers: { "systemctl --user": (args) => (args[1] === "is-active" ? done("active\n") : done("3000000000\n")) } });
  running.files.set(unitFor("instance", running.deps).path, "x");
  assert.equal(activeForMs("instance", running.deps, 3_090_000), 90_000, "active since 3000 s of uptime, now 3090 s: 90 s");
  const stopped = dependencies("linux", { answers: { "systemctl --user": () => done("inactive\n") } });
  stopped.files.set(unitFor("instance", stopped.deps).path, "x");
  assert.equal(activeForMs("instance", stopped.deps, 3_090_000), null);
  assert.equal(activeForMs("instance", dependencies("linux").deps, 3_090_000), null, "not registered");
});

test("a unit systemd reads as bad-setting is said with the line systemd-analyze refused, and status names start as the fix", async () => {
  const refused = "/u/.config/systemd/user/atomaut-instance.service:6: WorkingDirectory= path is not absolute, ignoring: \"/home/agent/repos/agent-org\"";
  const { deps: serviceDeps, files } = dependencies("linux", { answers: {
    "systemctl --user": (args) => done(args[1] === "show" ? "bad-setting\n" : args[1] === "is-active" ? "inactive\n" : ""),
    "systemd-analyze --user": () => ({ status: 1, stdout: "", stderr: `${refused}\natomaut-instance.service: Unit configuration has fatal error, unit will not be started.\nunrelated line\n` }),
  } });
  assert.equal(unitProblem("instance", serviceDeps), null, "an unregistered unit has no load state to report");
  files.set(unitFor("instance", serviceDeps).path, "[Service]\nWorkingDirectory=\"/home/agent/repos/agent-org\"\n");
  const problem = unitProblem("instance", serviceDeps) ?? "";
  assert.match(problem, /^systemd reads atomaut-instance.service as bad-setting: /);
  assert.ok(problem.includes("WorkingDirectory= path is not absolute"));
  assert.ok(!problem.includes("unrelated line"));
  const lines: string[] = [];
  assert.equal(await main(["status"], serviceDeps, { out: { log: (line: string) => lines.push(line), error: (line: string) => lines.push(line) } }), 3);
  assert.match(lines[0], /^instance: stopped \(systemd atomaut-instance.service\)\. systemd reads .* as bad-setting: .*`atomaut start instance` writes the unit again$/);
});

test("a loaded unit, and any unit under launchd, has no load problem", () => {
  const { deps: serviceDeps, files } = dependencies("linux", { answers: { "systemctl --user": () => done("loaded\n") } });
  files.set(unitFor("instance", serviceDeps).path, "");
  assert.equal(unitProblem("instance", serviceDeps), null);
  const mac = dependencies("darwin");
  mac.files.set(unitFor("instance", mac.deps).path, "");
  assert.equal(unitProblem("instance", mac.deps), null);
});

test("the terminal refuses, naming the host file, one it cannot read or that is not a JSON object, and never falls back to tickets on 7318", async () => {
  for (const [text, reason] of [[null, /cannot be read/], ["{ not json", /is not valid JSON/], ["[1]", /does not hold a JSON object/]] as const) await assertTerminalRefuses(withTerminal("linux"), [text, reason]);
});

async function assertTerminalRefuses(made: ReturnType<typeof dependencies>, [text, reason]: readonly [string | null, RegExp]) {
  const hostFile = join(made.home, ".atomaut", "host.json");
  if (text === null) made.files.delete(hostFile);
  else made.files.set(hostFile, text);
  assert.throws(() => unitFor("terminal", made.deps), (err: Error) => reason.test(err.message) && err.message.includes(hostFile));
  const errors: string[] = [];
  assert.equal(await main(["start", "terminal"], made.deps, { out: { log: () => {}, error: (line: string) => errors.push(line) } }), 2);
  assert.ok(!made.files.has(join(made.home, ".config", "systemd", "user", "atomaut-terminal.service")), "no unit is written on the defaults");
  assert.equal(serviceState("terminal", made.deps), "not-registered");
}

test("A11-478: serviceStateAsync reads what serviceState reads with its one call made asynchronously, and never calls the synchronous run", async () => {
  for (const probe of [["linux", "systemctl", "active\n", false], ["darwin", "launchctl", "state = running\n", false], ["darwin", "launchctl", "", true]] as const) await assertAsyncReadMatches(probe);
  const { deps: bare } = dependencies("linux");
  assert.equal(await serviceStateAsync("ui", bare, async () => assert.fail("a service with no unit file is not asked about")), "not-registered");
});

type ProbeCase = readonly [platform: "linux" | "darwin", file: "systemctl" | "launchctl", answer: string, interval: boolean];

async function assertAsyncReadMatches([platform, file, answer, interval]: ProbeCase) {
  const made = dependencies(platform, { answers: { [`${file} ${file === "systemctl" ? "--user" : "print"}`]: () => done(answer) } });
  const name = interval ? "auto-update" : "instance";
  made.files.set(unitFor(name, made.deps).path, "unit");
  const sync = serviceState(name, made.deps);
  made.calls.length = 0;
  const asked: string[] = [];
  const state = await serviceStateAsync(name, made.deps, async (called, args) => { asked.push([called, ...args].join(" ")); return done(answer); });
  assert.deepEqual([state, sync], ["running", "running"], `${platform} ${name}`);
  assert.deepEqual(made.calls, [], "no synchronous call");
  assert.equal(asked.length, 1);
  assert.ok(asked[0].startsWith(file));
}
