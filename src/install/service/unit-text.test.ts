// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `launchctl` and `systemctl` are a recording stand-in, and every unit is written into a temporary HOME
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COMMANDS } from "../../commands.ts";
import { limitFault, restarts } from "../../packaging/restart-limit-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { addRelease } from "../terminal-holder/terminal-release-fixture.ts";
import { reloadService, restartService, SERVICE_NAMES, servicePath, serviceState, startService, stopService, unitFor, type ServiceDependencies } from "../service.ts";
import { done, absent, ROOT, withTerminal, addSourceBuild, dependencies } from "./service-rig-fixture.ts";
import type { Answer } from "./service-rig-fixture.types.ts";

/** `withTerminal` on `platform` with `answers`, with the plugin in a temporary folder that holds a release and no `node_modules` or `dist`, on the machine's real files for it. */
function withRelease(answers: Record<string, Answer> = {}) {
  const made = withTerminal("linux", { host: {}, answers: answers });
  const root = temporaryDirectory("service-plugin-");
  const environment = { PATH: "/opt/bin:/usr/bin", ATOMAUT_HOME: join(made.home, ".atomaut") };
  made.files.set(join(made.home, ".config", "herdr", "plugins.json"), JSON.stringify([{ plugin_id: "devswha.ovis", plugin_root: root, source: { owner: "devswha", repo: "herdr-web-ui" } }]));
  addRelease(root, "0.5.16-aaaa");
  const serviceDependencies: ServiceDependencies = { ...made.deps, env: environment, exists: (path) => made.files.has(path) || existsSync(path) };
  return { ...made, deps: serviceDependencies, root, staged: join(made.home, ".atomaut", "terminal", "releases", "0.5.16-aaaa") };
}

test("HEY-78: the terminal unit of a plugin with a release runs the staged copy, and needs no bun", async () => {
  const made = withRelease();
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
  const made = withRelease();
  rmSync(join(made.root, ".ovis", "server", "bin", "bin", "ovis-launcher"));
  const unit = unitFor("terminal", made.deps);
  assert.ok(unit.text.includes(`ExecStart="${made.staged}/ovis-server" "supervisor"`), unit.text);
});

test("HEY-78: reloading the terminal copies the release its unit names", () => {
  const made = withRelease();
  reloadService("terminal", made.deps);
  assert.equal(readFileSync(join(made.staged, "ovis-server"), "utf8"), "0.5.16-aaaa ovis-server");
});

test("HEY-78: a bin link that leads outside releases/ gives no unit, rather than one that runs the unbuilt source", async () => {
  const made = withRelease();
  const link = join(made.root, ".ovis", "server", "bin");
  const elsewhere = addRelease(temporaryDirectory("service-other-plugin-"), "0.5.16-bbbb");
  rmSync(link);
  symlinkSync(elsewhere, link);
  await assert.rejects(startService("terminal", made.deps), /has no prebuilt release and no build/);
});

test("HEY-78: a plugin with neither a release nor a build gets no unit, yet a registered terminal can still be asked about and stopped", async () => {
  const made = withRelease({ "systemctl --user": (arguments_) => done(arguments_[1] === "is-active" ? "active\n" : "") });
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
  const { deps: serviceDependencies, home } = dependencies("linux");
  const unit = unitFor("instance", serviceDependencies);
  assert.equal(unit.path, join(home, ".config", "systemd", "user", "atomaut-instance.service"));
  assert.match(unit.text, /^ExecStart="\/opt\/node\/bin\/node" "\/opt\/agent-org\/src\/bin\.ts" "ticket:serve" "--no-open"$/m);
  assert.match(unit.text, new RegExp(`^Environment="ATOMAUT_HOST=${join(home, ".atomaut", "host.json")}"$`, "m"));
  assert.match(unit.text, /^Environment="PATH=\/opt\/bin:\/usr\/bin"$/m);
});

test("the launchd agent carries the same command, and a path is escaped for XML", () => {
  const { deps: serviceDependencies, home } = dependencies("darwin", { answers: {}, overrides: { toolRoot: "/opt/a&b" } });
  const unit = unitFor("instance", serviceDependencies);
  assert.equal(unit.path, join(home, "Library", "LaunchAgents", "io.github.atomaut.instance.plist"));
  assert.match(unit.text, /<string>\/opt\/a&amp;b\/src\/bin\.ts<\/string>\n {4}<string>ticket:serve<\/string>/);
  assert.equal(unit.log, join(home, ".atomaut", "logs", "instance.log"));
});

test("a service whose command the table lacks is refused by name, and is not registered", () => {
  const commands = { ...COMMANDS } as Record<string, string>;
  delete commands["ticket:ui"];
  const { deps: serviceDependencies } = dependencies("linux", { answers: {}, overrides: { commands } });
  assert.throws(() => unitFor("ui", serviceDependencies), /runs `atomaut ticket:ui`, which this version of atomaut does not have/);
  assert.equal(serviceState("ui", serviceDependencies), "not-registered");
});

test("a unit escapes $ and % for systemd, and refuses a line break in any value it carries", () => {
  const { deps: serviceDependencies } = dependencies("linux", { answers: {}, overrides: { toolRoot: "/opt/a$b%c" } });
  assert.match(unitFor("instance", serviceDependencies).text, /^ExecStart="\/opt\/node\/bin\/node" "\/opt\/a\$\$b%%c\/src\/bin\.ts"/m);
  const broken = dependencies("linux", { answers: {}, overrides: { env: { ATOMAUT_HOME: "/x\n[Service]\nExecStartPre=/bin/false" } } }).deps;
  assert.throws(() => unitFor("instance", broken), /line break/);
});

test("the service's PATH keeps absolute entries and drops a project's node_modules/.bin", () => {
  assert.equal(servicePath("/p/node_modules/.bin::relative:/opt/bin:/usr/bin"), "/opt/bin:/usr/bin");
  assert.equal(servicePath(undefined), "/usr/local/bin:/usr/bin:/bin");
});

test("the linux unit writes WorkingDirectory unquoted, while ExecStart and Environment keep their quotes", () => {
  const { deps: serviceDependencies } = dependencies("linux");
  const unit = unitFor("instance", serviceDependencies);
  assert.match(unit.text, /^WorkingDirectory=\/opt\/agent-org$/m);
  assert.match(unit.text, /^ExecStart="\/opt\/node\/bin\/node" /m);
  assert.match(unit.text, /^Environment="PATH=\/opt\/bin:\/usr\/bin"$/m);
});

test("a tool root with a space is written as is, and one with % is written %%, both unquoted", () => {
  const spaced = unitFor("instance", dependencies("linux", { answers: {}, overrides: { toolRoot: "/opt/my agent" } }).deps);
  assert.match(spaced.text, /^WorkingDirectory=\/opt\/my agent$/m);
  const percent = unitFor("instance", dependencies("linux", { answers: {}, overrides: { toolRoot: "/opt/a%b" } }).deps);
  assert.match(percent.text, /^WorkingDirectory=\/opt\/a%%b$/m);
});

/**
 * systemd-analyze is the reader systemd itself uses: it refuses a quoted WorkingDirectory as "path is not absolute", so a grep for the quotes alone would not prove the unit starts.
 */
const systemdAnalyze = spawnSync("systemd-analyze", ["--version"]);
test("systemd-analyze reads the written unit and reports no WorkingDirectory finding", { skip: systemdAnalyze.error && "systemd-analyze is not on this machine" }, () => {
  const { deps: serviceDependencies } = dependencies("linux", { answers: {}, overrides: { toolRoot: "/opt/a b%c" } });
  const path = join(temporaryDirectory("unit-"), "atomaut-instance.service");
  writeFileSync(path, unitFor("instance", serviceDependencies).text);
  const verify = spawnSync("systemd-analyze", ["verify", path], { encoding: "utf8" });
  assert.equal(verify.error, undefined);
  assert.doesNotMatch(`${verify.stdout}${verify.stderr}`, /WorkingDirectory/);
});

// eslint-disable-next-line unicorn/prefer-https -- Apple's plist DOCTYPE is written with http, and the expected bytes must match what unit-files.ts writes
const applePlistDoctype ='<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">';

test("the launchd plist of the instance, byte for byte: the linux unit's settings are not in it, and the refusal variable is (HEY-123)", () => {
  const { deps: serviceDependencies } = dependencies("darwin", { answers: {}, overrides: { home: "/home/tester", toolRoot: "/opt/agent-org" } });
  assert.equal(unitFor("instance", serviceDependencies).text, `<?xml version="1.0" encoding="UTF-8"?>
${applePlistDoctype}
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
  const { deps: serviceDependencies, home } = withTerminal("linux");
  const unit = unitFor("terminal", serviceDependencies);
  assert.equal(unit.id, "atomaut-terminal.service");
  assert.match(unit.text, new RegExp(String.raw`^ExecStart="${home}/\.bun/bin/bun" "${ROOT}/server/supervisor\.ts"$`, "m"));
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
  const { deps: serviceDependencies, home } = withTerminal("linux", { host: host });
  const text = unitFor("terminal", serviceDependencies).text;
  assert.ok(text.includes(`Environment="HERDR_SOCKET=${home}/.config/herdr/sessions/work/herdr.sock"`));
  assert.ok(text.includes(`Environment="PORT=7400"`));
  assert.ok(text.includes(`Environment="HERDR_PLUGIN_STATE_DIR=${home}/.local/state/herdr-web-ui-work"`));
  const plist = unitFor("terminal", withTerminal("darwin", { host: host }).deps);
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

/** The dependencies of a Linux machine with a herdr on its PATH. */
const withHerdr = (): ServiceDependencies => {
  const made = dependencies("linux");
  made.files.set("/opt/bin/herdr", "");
  return made.deps;
};

test("HEY-296: every service unit atomaut writes on Linux that restarts has a limit it can reach, or says why it is endless", () => {
  const units = SERVICE_NAMES.filter((name) => name !== "listener").map((name) => ({ name, text: unitFor(name, name === "terminal" ? withTerminal("linux").deps : withHerdr()).text }));
  const restarting = units.filter(({ text }) => restarts(text));
  assert.deepEqual(restarting.map(({ name }) => name), ["herdr", "instance", "ui", "terminal"], "the daemons: the listener is a macOS service, and on Linux its unit is a template");
  assert.deepEqual(restarting.map(({ name, text }) => { const fault = limitFault(text); return fault === null ? null : `${name}: ${fault}`; }).filter((line) => line !== null), []);
  assert.deepEqual(restarting.filter(({ text }) => text.includes("StartLimitIntervalSec=0")).map(({ name }) => name), ["herdr", "instance"]);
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
  assert.deepEqual(linux.calls, ["systemctl --user daemon-reload", "systemctl --user reset-failed atomaut-terminal.service", "systemctl --user restart atomaut-terminal.service"]);
  linux.calls.length = 0;
  restartService("terminal", linux.deps);
  assert.deepEqual(linux.calls, ["systemctl --user reset-failed atomaut-terminal.service", "systemctl --user restart atomaut-terminal.service"], "HEY-296: a restart alone forgets the failures too");
  const prints = [done("state = running\n"), absent];
  const mac = withTerminal("darwin", { host: {}, answers: { "launchctl print": () => prints.shift() ?? absent } });
  moved(mac);
  const plist = unitFor("terminal", mac.deps);
  reloadService("terminal", { ...mac.deps, pause: () => {} });
  assert.match(mac.files.get(plist.path) ?? "", /devswha\.herdr-web-ui-NEW/);
  assert.deepEqual(mac.calls.map((call) => call.split(" ").slice(0, 2).join(" ")), ["launchctl print", "launchctl bootout", "launchctl print", "launchctl bootstrap"]);
  assert.throws(() => reloadService("terminal", { ...linux.deps, run: () => ({ status: 1, stdout: "", stderr: "Failed to restart" }) }), /systemctl --user daemon-reload failed: Failed to restart/);
});

test("a stopped instance or ui is not a failed unit, and is still restarted (HEY-289)", () => {
  const { deps: serviceDependencies } = withTerminal("linux");
  for (const name of ["instance", "ui"] as const) assert.match(unitFor(name, serviceDependencies).text, /^SuccessExitStatus=143\nRestartForceExitStatus=143$/m, name);
  assert.doesNotMatch(unitFor("terminal", serviceDependencies).text, /SuccessExitStatus/);
});
