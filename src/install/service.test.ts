// no-token: none -- `launchctl` and `systemctl` are a recording stand-in, and every unit is written into a temporary HOME
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COMMANDS } from "../commands.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { addRelease } from "./terminal-release-fixture.ts";
import {
  activeForMs, main, registerService, reloadService, ServiceRefusal, servicePath, serviceState,
  startService, stopService, unitFor, unitProblem,
} from "./service.ts";
import { TAILSCALE_MISSING } from "../../plugins/tailscale/tailnet.ts";
import {
  AGENTS_HOST, ROOT, SERVED, absent, addSourceBuild, assertTerminalRefuses, deps, done,
  onTailnet, systemdAnalyze, withRelease, withTerminal,
} from "./service.test.support.ts";

test("HEY-78: the terminal unit of a plugin with a release runs the staged copy, and needs no bun", async () => {
  const made = withRelease("linux");
  made.files.delete(join(made.home, ".bun", "bin", "bun"));
  const unit = unitFor("terminal", made.deps);
  assert.ok(unit.text.includes(`ExecStart="${made.staged}/bin/ovis-launcher" "${made.staged}/ovis-server" "launch-plan"`), unit.text);
  assert.ok(unit.text.includes(`WorkingDirectory=${made.staged}`));
  assert.equal(existsSync(made.staged), false, "naming the unit copies nothing: `status` and `doctor` ask for it too");
  await startService("terminal", made.deps);
  assert.equal(existsSync(join(made.staged, "bin", "ovis-launcher")), true, "writing it does");
  assert.equal(made.files.get(unit.path), unit.text);
});

test("HEY-78: the terminal unit of a release with no launcher runs the staged server's supervisor", () => {
  const made = withRelease("linux");
  rmSync(join(made.root, ".ovis", "server", "bin", "bin", "ovis-launcher"));
  const unit = unitFor("terminal", made.deps);
  assert.ok(unit.text.includes(`ExecStart="${made.staged}/ovis-server" "supervisor"`), unit.text);
});

test("HEY-78: reloading the terminal copies the release its unit names", () => {
  const made = withRelease("linux");
  reloadService("terminal", made.deps);
  assert.equal(readFileSync(join(made.staged, "ovis-server"), "utf8"), "0.5.16-aaaa ovis-server");
});

test("HEY-78: a bin link that leads outside releases/ gives no unit, rather than one that runs the unbuilt source", async () => {
  const made = withRelease("linux");
  const link = join(made.root, ".ovis", "server", "bin");
  const elsewhere = addRelease(tmpDir("service-other-plugin-"), "0.5.16-bbbb");
  rmSync(link);
  symlinkSync(elsewhere, link);
  await assert.rejects(startService("terminal", made.deps), /has no prebuilt release and no build/);
});

test("HEY-78: a plugin with neither a release nor a build gets no unit, yet a registered terminal can still be asked about and stopped", async () => {
  const made = withRelease("linux", { "systemctl --user": (args) => done(args[1] === "is-active" ? "active\n" : "") });
  rmSync(join(made.root, ".ovis"), { recursive: true });
  const unit = unitFor("terminal", made.deps);
  made.files.set(unit.path, "the unit of the release it had");
  const refused = /has no prebuilt release and no build, so the terminal service has nothing to run\. Run `atomaut doctor --fix`/;
  await assert.rejects(startService("terminal", made.deps), refused);
  assert.throws(() => reloadService("terminal", made.deps), refused);
  assert.equal(made.files.get(unit.path), "the unit of the release it had");
  assert.equal(serviceState("terminal", made.deps), "running");
  await stopService("terminal", made.deps);
  assert.ok(made.calls.includes("systemctl --user disable --now atomaut-terminal.service"));
});

test("the instance service's systemd unit runs ticket:serve with the host file, from this node", () => {
  const { deps: serviceDeps, home } = deps("linux");
  const unit = unitFor("instance", serviceDeps);
  assert.equal(unit.path, join(home, ".config", "systemd", "user", "atomaut-instance.service"));
  assert.match(unit.text, /^ExecStart="\/opt\/node\/bin\/node" "\/opt\/agent-org\/src\/bin\.ts" "ticket:serve" "--no-open"$/m);
  assert.match(unit.text, new RegExp(`^Environment="ATOMAUT_HOST=${join(home, ".atomaut", "host.json")}"$`, "m"));
  assert.match(unit.text, /^Environment="PATH=\/opt\/bin:\/usr\/bin"$/m);
});

test("the launchd agent carries the same command, and a path is escaped for XML", () => {
  const { deps: serviceDeps, home } = deps("darwin", {}, { toolRoot: "/opt/a&b" });
  const unit = unitFor("instance", serviceDeps);
  assert.equal(unit.path, join(home, "Library", "LaunchAgents", "io.github.atomaut.instance.plist"));
  assert.match(unit.text, /<string>\/opt\/a&amp;b\/src\/bin\.ts<\/string>\n {4}<string>ticket:serve<\/string>/);
  assert.equal(unit.log, join(home, ".atomaut", "logs", "instance.log"));
});

test("a service whose command the table lacks is refused by name, and is not registered", () => {
  const commands = { ...COMMANDS } as Record<string, string>;
  delete commands["ticket:ui"];
  const { deps: serviceDeps } = deps("linux", {}, { commands });
  assert.throws(() => unitFor("ui", serviceDeps), /runs `atomaut ticket:ui`, which this version of atomaut does not have/);
  assert.equal(serviceState("ui", serviceDeps), "not-registered");
});

test("start ui writes a unit that runs ticket:ui, and start instance one that runs ticket:serve", async () => {
  const { deps: serviceDeps, files } = deps("linux");
  const ui = await startService("ui", serviceDeps);
  assert.equal(ui.id, "atomaut-ui.service");
  assert.match(files.get(ui.path) ?? "", /^ExecStart="\/opt\/node\/bin\/node" "\/opt\/agent-org\/src\/bin\.ts" "ticket:ui" "--no-open"$/m);
  assert.match(files.get((await startService("instance", serviceDeps)).path) ?? "", /"ticket:serve" "--no-open"$/m);
});

test("start writes the unit and enables and starts it; status reads running; stop disables it", async () => {
  const { deps: serviceDeps, files, calls } = deps("linux", { "systemctl --user": (args) => done(args[1] === "is-active" ? "active\n" : "") });
  await startService("instance", serviceDeps);
  assert.ok(files.has(unitFor("instance", serviceDeps).path));
  assert.deepEqual(calls, ["systemctl --user daemon-reload", "systemctl --user enable atomaut-instance.service", "systemctl --user restart atomaut-instance.service"]);
  assert.equal(serviceState("instance", serviceDeps), "running");
  calls.length = 0;
  await stopService("instance", serviceDeps);
  assert.deepEqual(calls, ["systemctl --user disable --now atomaut-instance.service"]);
});

test("on launchd, start boots a loaded agent out before bootstrapping the new plist", async () => {
  // Loaded when start looks, gone when the wait after the bootout looks, running once it is bootstrapped.
  const prints = [done("state = running\n"), absent];
  const { deps: serviceDeps, calls } = deps("darwin", { "launchctl print": () => prints.shift() ?? done("state = running\n") }, { pause: () => {} });
  await startService("instance", serviceDeps);
  assert.deepEqual(calls, [
    "launchctl enable gui/501/io.github.atomaut.instance", "launchctl print gui/501/io.github.atomaut.instance",
    "launchctl bootout gui/501/io.github.atomaut.instance", "launchctl print gui/501/io.github.atomaut.instance",
    `launchctl bootstrap gui/501 ${unitFor("instance", serviceDeps).path}`,
  ]);
  assert.equal(serviceState("instance", serviceDeps), "running");
});

test("status tells registered-and-stopped from not registered, and exits 3 for both", async () => {
  const { deps: serviceDeps, files } = deps("darwin", { "launchctl print": () => absent });
  const lines: string[] = [];
  const out = { log: (line: string) => lines.push(line), error: (line: string) => lines.push(line) };
  assert.equal(await main(["status"], serviceDeps, out), 3);
  files.set(unitFor("instance", serviceDeps).path, "");
  assert.equal(await main(["status", "instance"], serviceDeps, out), 3);
  assert.deepEqual(lines, ["instance: not registered (launchd io.github.atomaut.instance)", "instance: stopped (launchd io.github.atomaut.instance)"]);
});

test("start refuses without a host file, and an unknown service or platform, with exit 2", async () => {
  const { deps: serviceDeps, files, home } = deps("linux");
  files.delete(join(home, ".atomaut", "host.json"));
  const errors: string[] = [];
  const out = { log: () => {}, error: (line: string) => errors.push(line) };
  assert.equal(await main(["start"], serviceDeps, out), 2);
  assert.equal(await main(["start", "board"], serviceDeps, out), 2);
  assert.equal(await main(["status"], { ...serviceDeps, platform: "win32" }, out), 2);
  assert.match(errors[0], /Run `atomaut onboard` first/);
  assert.match(errors[1], /`board` is not a service/);
  assert.match(errors[2], /this machine is win32/);
});

test("a unit escapes $ and % for systemd, and refuses a line break in any value it carries", () => {
  const { deps: serviceDeps } = deps("linux", {}, { toolRoot: "/opt/a$b%c" });
  assert.match(unitFor("instance", serviceDeps).text, /^ExecStart="\/opt\/node\/bin\/node" "\/opt\/a\$\$b%%c\/src\/bin\.ts"/m);
  const broken = deps("linux", {}, { env: { ATOMAUT_HOME: "/x\n[Service]\nExecStartPre=/bin/false" } }).deps;
  assert.throws(() => unitFor("instance", broken), /line break/);
});

test("the service's PATH keeps absolute entries and drops a project's node_modules/.bin", () => {
  assert.equal(servicePath("/p/node_modules/.bin::relative:/opt/bin:/usr/bin"), "/opt/bin:/usr/bin");
  assert.equal(servicePath(undefined), "/usr/local/bin:/usr/bin:/bin");
});

test("the linux unit writes WorkingDirectory unquoted, while ExecStart and Environment keep their quotes", () => {
  const { deps: serviceDeps } = deps("linux");
  const unit = unitFor("instance", serviceDeps);
  assert.match(unit.text, /^WorkingDirectory=\/opt\/agent-org$/m);
  assert.match(unit.text, /^ExecStart="\/opt\/node\/bin\/node" /m);
  assert.match(unit.text, /^Environment="PATH=\/opt\/bin:\/usr\/bin"$/m);
});

test("a tool root with a space is written as is, and one with % is written %%, both unquoted", () => {
  const spaced = unitFor("instance", deps("linux", {}, { toolRoot: "/opt/my agent" }).deps);
  assert.match(spaced.text, /^WorkingDirectory=\/opt\/my agent$/m);
  const percent = unitFor("instance", deps("linux", {}, { toolRoot: "/opt/a%b" }).deps);
  assert.match(percent.text, /^WorkingDirectory=\/opt\/a%%b$/m);
});

test("systemd-analyze reads the written unit and reports no WorkingDirectory finding", { skip: systemdAnalyze.error && "systemd-analyze is not on this machine" }, () => {
  const { deps: serviceDeps } = deps("linux", {}, { toolRoot: "/opt/a b%c" });
  const path = join(tmpDir("unit-"), "atomaut-instance.service");
  writeFileSync(path, unitFor("instance", serviceDeps).text);
  const verify = spawnSync("systemd-analyze", ["verify", path], { encoding: "utf8" });
  assert.equal(verify.error, undefined);
  assert.doesNotMatch(`${verify.stdout}${verify.stderr}`, /WorkingDirectory/);
});

test("the launchd plist of the instance, byte for byte: the linux unit's settings are not in it, and the refusal variable is (HEY-123)", () => {
  const { deps: serviceDeps } = deps("darwin", {}, { home: "/home/tester", toolRoot: "/opt/agent-org" });
  assert.equal(unitFor("instance", serviceDeps).text, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>io.github.atomaut.instance</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/node/bin/node</string>
    <string>/opt/agent-org/src/bin.ts</string>
    <string>ticket:serve</string>
    <string>--no-open</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>ATOMAUT_HOST</key>
    <string>/home/tester/.atomaut/host.json</string>
    <key>ATOMAUT_HOME</key>
    <string>/home/tester/.atomaut</string>
    <key>PATH</key>
    <string>/opt/bin:/usr/bin</string>
    <key>ATOMAUT_REFUSED_EXIT</key>
    <string>0</string>
  </dict>
  <key>WorkingDirectory</key>
  <string>/opt/agent-org</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>/home/tester/.atomaut/logs/instance.log</string>
  <key>StandardErrorPath</key>
  <string>/home/tester/.atomaut/logs/instance.log</string>
</dict>
</plist>
`);
});

test("the terminal unit runs the plugin's supervisor with bun, on 127.0.0.1:7318, attached by HERDR_SOCKET to the tickets session", () => {
  const { deps: serviceDeps, home } = withTerminal("linux");
  const unit = unitFor("terminal", serviceDeps);
  assert.equal(unit.id, "atomaut-terminal.service");
  assert.match(unit.text, new RegExp(`^ExecStart="${home}/\\.bun/bin/bun" "${ROOT}/server/supervisor\\.ts"$`, "m"));
  assert.match(unit.text, new RegExp(`^WorkingDirectory=${ROOT}$`, "m"));
  for (const line of [
    "PORT=7318", "HOST=127.0.0.1", `HERDR_SOCKET=${home}/.config/herdr/sessions/tickets/herdr.sock`, `HERDR_PLUGIN_ROOT=${ROOT}`,
    `HERDR_PLUGIN_STATE_DIR=${home}/.local/state/herdr-web-ui-tickets`, `HERDR_PLUGIN_CONFIG_DIR=${home}/.config/herdr-web-ui-tickets`, "HERDR_WEB_TELEMETRY=0",
    `PATH=${home}/.bun/bin:/opt/bin:/usr/bin`,
  ]) assert.ok(unit.text.includes(`Environment="${line}"`), `missing ${line}`);
  assert.doesNotMatch(unit.text, /HERDR_SOCKET_PATH/, "the plugin reads HERDR_SOCKET; HERDR_SOCKET_PATH alone attached to herdr's default session");
  assert.doesNotMatch(unit.text, /RestartPreventExitStatus/, "exit 2 is agent-org's refusal, not bun's");
});

test("the terminal serves the host file's herdr session, on the port its tickets.terminal names, and the launchd agent carries the same", () => {
  const host = { tickets: { herdrSession: "work", terminal: "http://127.0.0.1:7400/?ws={workspace}&pane={pane}&view=terminal" } };
  const { deps: serviceDeps, home } = withTerminal("linux", host);
  const text = unitFor("terminal", serviceDeps).text;
  assert.ok(text.includes(`Environment="HERDR_SOCKET=${home}/.config/herdr/sessions/work/herdr.sock"`));
  assert.ok(text.includes(`Environment="PORT=7400"`));
  assert.ok(text.includes(`Environment="HERDR_PLUGIN_STATE_DIR=${home}/.local/state/herdr-web-ui-work"`));
  const plist = unitFor("terminal", withTerminal("darwin", host).deps);
  assert.equal(plist.id, "io.github.atomaut.terminal");
  assert.match(plist.text, /<key>HERDR_SOCKET<\/key>\n {4}<string>[^<]*\/sessions\/work\/herdr\.sock<\/string>/);
  assert.match(plist.text, /<key>RunAtLoad<\/key>\n {2}<true\/>/);
});

test("the terminal is refused, naming the fix, without the plugin or without bun, and then reads as not registered", () => {
  const noPlugin = withTerminal("linux");
  noPlugin.files.delete(join(noPlugin.home, ".config", "herdr", "plugins.json"));
  assert.throws(() => unitFor("terminal", noPlugin.deps), /Run `atomaut onboard`, which installs it at its newest release tag/);
  assert.equal(serviceState("terminal", noPlugin.deps), "not-registered");
  const noBun = withTerminal("linux");
  noBun.files.delete(join(noBun.home, ".bun", "bin", "bun"));
  assert.throws(() => unitFor("terminal", noBun.deps), /runs on bun, and this machine has none/);
  const bunOnPath = withTerminal("linux");
  bunOnPath.files.delete(join(bunOnPath.home, ".bun", "bin", "bun"));
  bunOnPath.files.set("/opt/bin/bun", "");
  assert.match(unitFor("terminal", bunOnPath.deps).text, /^ExecStart="\/opt\/bin\/bun" /m);
});

test("start, stop and status take the terminal by name", async () => {
  const { deps: serviceDeps, calls } = withTerminal("linux", {}, { "systemctl --user": (args) => done(args[1] === "is-active" ? "active\n" : "") });
  const lines: string[] = [];
  const out = { log: (line: string) => lines.push(line), error: (line: string) => lines.push(line) };
  assert.equal(await main(["start", "terminal"], serviceDeps, out), 0);
  assert.ok(calls.includes("systemctl --user restart atomaut-terminal.service"));
  assert.equal(await main(["status", "terminal"], serviceDeps, out), 0);
  assert.equal(await main(["stop", "terminal"], serviceDeps, out), 0);
  assert.ok(calls.includes("systemctl --user disable --now atomaut-terminal.service"));
  assert.match(lines[1], /^terminal: running \(systemd atomaut-terminal.service\)$/);
});

test("A11-184: reloading the terminal writes its unit from the plugin_root installed now and restarts it: on systemd after a daemon-reload, on launchd by booting the agent out and in", () => {
  const moved = (made: ReturnType<typeof withTerminal>) => {
    made.files.set(join(made.home, ".config", "herdr", "plugins.json"), JSON.stringify([{ plugin_id: "devswha.herdr-web-ui", plugin_root: "/h/plugins/devswha.herdr-web-ui-NEW" }]));
    addSourceBuild(made.files, "/h/plugins/devswha.herdr-web-ui-NEW");
  };
  const linux = withTerminal("linux");
  moved(linux);
  const unit = unitFor("terminal", linux.deps);
  linux.files.set(unit.path, "old");
  reloadService("terminal", linux.deps);
  assert.match(linux.files.get(unit.path) ?? "", /devswha\.herdr-web-ui-NEW/);
  assert.deepEqual(linux.calls, ["systemctl --user daemon-reload", "systemctl --user restart atomaut-terminal.service"]);
  const prints = [done("state = running\n"), absent];
  const mac = withTerminal("darwin", {}, { "launchctl print": () => prints.shift() ?? absent });
  moved(mac);
  const plist = unitFor("terminal", mac.deps);
  reloadService("terminal", { ...mac.deps, pause: () => {} });
  assert.match(mac.files.get(plist.path) ?? "", /devswha\.herdr-web-ui-NEW/);
  assert.deepEqual(mac.calls.map((call) => call.split(" ").slice(0, 2).join(" ")), ["launchctl print", "launchctl bootout", "launchctl print", "launchctl bootstrap"]);
  assert.throws(() => reloadService("terminal", { ...linux.deps, run: () => ({ status: 1, stdout: "", stderr: "Failed to restart" }) }), /systemctl --user daemon-reload failed: Failed to restart/);
});

// AUTO-UPDATE: `atomaut update` every ten minutes (A11-169), so a merged fix reaches the instance without a person.
test("auto-update on systemd is a timer that fires every ten minutes; start writes it and enables the timer", async () => {
  const { deps: serviceDeps, calls } = deps("linux");
  const unit = await startService("auto-update", serviceDeps);
  assert.equal(unit.id, "atomaut-auto-update.timer");
  assert.match(unit.text, /^OnCalendar=\*:0\/10$/m);
  assert.match(unit.text, /^RandomizedDelaySec=60$/m);
  assert.deepEqual(calls, ["systemctl --user daemon-reload", "systemctl --user enable atomaut-auto-update.timer", "systemctl --user restart atomaut-auto-update.timer"]);
});

test("auto-update on systemd: the timer names its oneshot service, which runs the update command with the host file", async () => {
  const { deps: serviceDeps, files, home } = deps("linux");
  const unit = await startService("auto-update", serviceDeps);
  assert.match(unit.text, /^Unit=atomaut-auto-update.service$/m);
  assert.match(unit.text, /^WantedBy=timers\.target$/m);
  const service = files.get(join(home, ".config", "systemd", "user", "atomaut-auto-update.service")) ?? "";
  assert.match(service, /^Type=oneshot$/m);
  assert.match(service, /^ExecStart="\/opt\/node\/bin\/node" "\/opt\/agent-org\/src\/bin\.ts" "update"$/m);
  assert.match(service, /^Environment="ATOMAUT_HOST=/m);
});

test("auto-update follows main when the update-channel file says so, and on launchd runs every ten minutes, not at load", () => {
  const linux = deps("linux");
  linux.files.set(join(linux.home, ".atomaut", "update-channel"), "main\n");
  assert.match(unitFor("auto-update", linux.deps).companion?.text ?? "", /"update" "--channel" "main"$/m);
  const { deps: serviceDeps, files, home } = deps("darwin", { "launchctl print": () => done("state = not running\n") });
  files.set(join(home, ".atomaut", "update-channel"), "nonsense");
  const plist = unitFor("auto-update", serviceDeps);
  assert.match(plist.text, /<key>StartInterval<\/key>\n {2}<integer>600<\/integer>\n {2}<key>RunAtLoad<\/key>\n {2}<false\/>/);
  assert.doesNotMatch(plist.text, /KeepAlive|--channel/);
  files.set(plist.path, plist.text);
  assert.equal(serviceState("auto-update", serviceDeps), "running", "a loaded interval job is between runs, not stopped");
});

// WATCHDOG (A11-363): `atomaut ticket:watchdog` every minute, which restarts the instance when it is stalled.
test("the watchdog on systemd is a timer that fires every minute, on the minute, and not a catch-up; its oneshot service runs ticket:watchdog and is ended by systemd if it hangs", async () => {
  const { deps: serviceDeps, files, home, calls } = deps("linux");
  const unit = await startService("watchdog", serviceDeps);
  assert.equal(unit.id, "atomaut-watchdog.timer");
  for (const line of [/^OnCalendar=minutely$/m, /^Persistent=false$/m, /^Unit=atomaut-watchdog.service$/m]) assert.match(unit.text, line);
  assert.deepEqual(calls, ["systemctl --user daemon-reload", "systemctl --user enable atomaut-watchdog.timer", "systemctl --user restart atomaut-watchdog.timer"]);
  const service = files.get(join(home, ".config", "systemd", "user", "atomaut-watchdog.service")) ?? "";
  const wanted = [/^Type=oneshot$/m, /^TimeoutStartSec=90$/m, /^ExecStart="\/opt\/node\/bin\/node" "\/opt\/agent-org\/src\/bin\.ts" "ticket:watchdog"$/m, /^Environment="ATOMAUT_HOST=/m];
  for (const line of wanted) assert.match(service, line);
});

test("the watchdog on launchd is an interval job of 60 s that does not run at load, and the auto-update timer is unchanged by it", () => {
  const { deps: serviceDeps } = deps("darwin");
  assert.match(unitFor("watchdog", serviceDeps).text, /<key>StartInterval<\/key>\n {2}<integer>60<\/integer>\n {2}<key>RunAtLoad<\/key>\n {2}<false\/>/);
  const linux = deps("linux").deps;
  assert.match(unitFor("auto-update", linux).text, /^OnCalendar=\*:0\/10$/m);
  assert.doesNotMatch(unitFor("auto-update", linux).companion?.text ?? "", /TimeoutStartSec/);
});

test("a version without the watchdog's command refuses the service by name, and registerService writes both units, enables and restarts the timer without any exposure", () => {
  const commands = { ...COMMANDS } as Record<string, string>;
  delete commands["ticket:watchdog"];
  assert.throws(() => unitFor("watchdog", deps("linux", {}, { commands }).deps), /runs `atomaut ticket:watchdog`, which this version of atomaut does not have/);
  const { deps: serviceDeps, files, calls, home } = deps("linux");
  registerService("watchdog", serviceDeps);
  assert.ok(files.has(join(home, ".config", "systemd", "user", "atomaut-watchdog.timer")) && files.has(join(home, ".config", "systemd", "user", "atomaut-watchdog.service")));
  assert.deepEqual(calls, ["systemctl --user daemon-reload", "systemctl --user enable atomaut-watchdog.timer", "systemctl --user restart atomaut-watchdog.timer"]);
});

test("activeForMs is how long the instance's unit has been active against the machine's uptime, and null for a unit that is not running", () => {
  const running = deps("linux", { "systemctl --user": (args) => (args[1] === "is-active" ? done("active\n") : done("3000000000\n")) });
  running.files.set(unitFor("instance", running.deps).path, "x");
  assert.equal(activeForMs("instance", running.deps, 3_090_000), 90_000, "active since 3000 s of uptime, now 3090 s: 90 s");
  const stopped = deps("linux", { "systemctl --user": () => done("inactive\n") });
  stopped.files.set(unitFor("instance", stopped.deps).path, "x");
  assert.equal(activeForMs("instance", stopped.deps, 3_090_000), null);
  assert.equal(activeForMs("instance", deps("linux").deps, 3_090_000), null, "not registered");
});

// A11-67: a unit systemd loads as bad-setting is said, with the line it refused, and start is the fix.
test("a unit systemd reads as bad-setting is said with the line systemd-analyze refused, and status names start as the fix", async () => {
  const refused = "/u/.config/systemd/user/atomaut-instance.service:6: WorkingDirectory= path is not absolute, ignoring: \"/home/agent/repos/agent-org\"";
  const { deps: serviceDeps, files } = deps("linux", {
    "systemctl --user": (args) => done(args[1] === "show" ? "bad-setting\n" : args[1] === "is-active" ? "inactive\n" : ""),
    "systemd-analyze --user": () => ({ status: 1, stdout: "", stderr: `${refused}\natomaut-instance.service: Unit configuration has fatal error, unit will not be started.\nunrelated line\n` }),
  });
  assert.equal(unitProblem("instance", serviceDeps), null, "an unregistered unit has no load state to report");
  files.set(unitFor("instance", serviceDeps).path, "[Service]\nWorkingDirectory=\"/home/agent/repos/agent-org\"\n");
  const problem = unitProblem("instance", serviceDeps) ?? "";
  assert.match(problem, /^systemd reads atomaut-instance.service as bad-setting: /);
  assert.ok(problem.includes("WorkingDirectory= path is not absolute"));
  assert.ok(!problem.includes("unrelated line"));
  const lines: string[] = [];
  assert.equal(await main(["status"], serviceDeps, { log: (line: string) => lines.push(line), error: (line: string) => lines.push(line) }), 3);
  assert.match(lines[0], /^instance: stopped \(systemd atomaut-instance.service\)\. systemd reads .* as bad-setting: .*`atomaut start instance` writes the unit again$/);
});

test("a loaded unit, and any unit under launchd, has no load problem", () => {
  const { deps: serviceDeps, files } = deps("linux", { "systemctl --user": () => done("loaded\n") });
  files.set(unitFor("instance", serviceDeps).path, "");
  assert.equal(unitProblem("instance", serviceDeps), null);
  const mac = deps("darwin");
  mac.files.set(unitFor("instance", mac.deps).path, "");
  assert.equal(unitProblem("instance", mac.deps), null);
});

test("the terminal refuses, naming the host file, one it cannot read or that is not a JSON object, and never falls back to tickets on 7318", async () => {
  for (const [text, reason] of [[null, /cannot be read/], ["{ not json", /is not valid JSON/], ["[1]", /does not hold a JSON object/]] as const) await assertTerminalRefuses(withTerminal("linux"), [text, reason]);
});

test("start ui with tickets.serve checks the tailnet, starts the unit, then serves its loopback port on the tailnet's 9443", async () => {
  const tailnet = onTailnet(SERVED);
  const started = await startService("ui", tailnet.deps);
  assert.equal(started.address, "https://agents.tail1234.ts.net:9443/");
  assert.deepEqual(tailnet.tailscale(), [
    "tailscale status --json",
    "tailscale serve status --json",
    "tailscale serve --bg --https=9443 http://127.0.0.1:4748",
  ]);
  assert.ok(tailnet.calls.indexOf("systemctl --user restart atomaut-ui.service") < tailnet.calls.indexOf("tailscale serve --bg --https=9443 http://127.0.0.1:4748"), "the serve call comes after the unit starts");
});

test("start terminal serves the port tickets.terminal names on loopback, not the default 7318", async () => {
  const tailnet = onTailnet({ ...SERVED, terminal: "http://127.0.0.1:7400/?ws={workspace}&pane={pane}&view=terminal" });
  const started = await startService("terminal", tailnet.deps);
  assert.equal(started.address, "https://agents.tail1234.ts.net:9444/");
  assert.equal(tailnet.tailscale().at(-1), "tailscale serve --bg --https=9444 http://127.0.0.1:7400");
});

test("with tickets.serve absent, start of ui and terminal touches no tailscale", async () => {
  const plain = onTailnet({});
  assert.equal((await startService("ui", plain.deps)).address, null);
  assert.equal((await startService("terminal", plain.deps)).address, null);
  assert.deepEqual(plain.tailscale(), []);
});

test("with tickets.serve absent, stop touches no tailscale", async () => {
  const plain = onTailnet({});
  plain.files.set(unitFor("ui", plain.deps).path, "");
  await stopService("ui", plain.deps);
  assert.deepEqual(plain.tailscale(), []);
});

test("the instance and auto-update never touch tailscale, even with tickets.serve set", async () => {
  const served = onTailnet(SERVED);
  assert.equal((await startService("instance", served.deps)).address, null);
  assert.equal((await startService("auto-update", served.deps)).address, null);
  served.files.set(unitFor("instance", served.deps).path, "");
  await stopService("instance", served.deps);
  assert.deepEqual(served.tailscale(), []);
});

test("a port that is on Funnel, or that another entry serves, is refused before anything starts, and the fix is named", async () => {
  const funnel = onTailnet(SERVED, { serve: JSON.stringify({ Web: { "agents.tail1234.ts.net:9443": { Handlers: { "/": { Proxy: "http://127.0.0.1:4748" } } } }, AllowFunnel: { "agents.tail1234.ts.net:9443": true } }) });
  await assert.rejects(startService("ui", funnel.deps), (err: unknown) => err instanceof ServiceRefusal
    && /on Funnel, which makes it public/.test(err.message) && /tickets\.providers\.exposure\.tailnetPorts\.ui/.test(err.message));
  assert.ok(!funnel.calls.some((call) => call.includes("--bg") || call.startsWith("systemctl")), "no unit was started and nothing was served");
  const foreign = onTailnet(SERVED, { serve: JSON.stringify({ Web: { "agents.tail1234.ts.net:9443": { Handlers: { "/": { Proxy: "http://127.0.0.1:9999" } } } } }) });
  await assert.rejects(startService("ui", foreign.deps), /already serves http:\/\/127\.0\.0\.1:9999 on the tailnet/);
  assert.ok(!foreign.calls.some((call) => call.includes("--bg")));
});

test("a missing tailscale, a node that is not Running and a serve call the user may not make each say what to do", async () => {
  const missing = onTailnet(SERVED, { status: { status: null, stdout: "", stderr: "spawnSync tailscale ENOENT" } });
  await assert.rejects(startService("ui", missing.deps), (err: unknown) => err instanceof ServiceRefusal && err.message === TAILSCALE_MISSING);
  const stopped = onTailnet(SERVED, { status: done(JSON.stringify({ BackendState: "Stopped", Self: { DNSName: "agents.tail1234.ts.net." } })) });
  await assert.rejects(startService("ui", stopped.deps), /is not Running on this machine \(BackendState Stopped\): run `sudo tailscale up`/);
  const denied = onTailnet(SERVED, { put: { status: 1, stdout: "", stderr: "Access denied: serve config denied" } });
  await assert.rejects(startService("ui", denied.deps), (err: unknown) => err instanceof ServiceRefusal
    && err.message.startsWith("the ui service started on 127.0.0.1, but the exposure does not reach it:")
    && err.message.includes("run `sudo tailscale set --operator=alice`, then start the service again"));
  assert.ok(denied.calls.includes("systemctl --user restart atomaut-ui.service"), "the unit started before the serve call was refused, and the refusal says so");
});

test("stop ui removes its own entry and no other: the agents host's Funnel on :443 and its :8443 are never named", async () => {
  const tailnet = onTailnet(SERVED, { serve: AGENTS_HOST });
  tailnet.files.set(unitFor("ui", tailnet.deps).path, "");
  await stopService("ui", tailnet.deps);
  assert.deepEqual(tailnet.tailscale(), [
    "tailscale status --json",
    "tailscale serve status --json",
    "tailscale serve status --json",
    "tailscale serve --https=9443 off",
  ]);
  assert.ok(!tailnet.calls.some((call) => /funnel|reset/.test(call)), "no funnel and no reset");
});

// ---- A11-162: the exposure is a plugin, so a block that names `local` serves nothing, and an injected exposure serves whatever it says

// ---- A11-279: the serves are checked and put back after a start, not only at `atomaut start`

