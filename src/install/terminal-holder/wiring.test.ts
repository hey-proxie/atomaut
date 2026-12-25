/** no-token: none -- the service manager is a recording stand-in, the port's holder is a fake, and no unit file is written to disk */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { COMMANDS } from "../../commands.ts";
import { reloadService, restartService, startService, unitFor, type ServiceDeps as ServiceDependencies } from "../service.ts";
import { migrateInstall } from "../tool-copy/tool-migrate.ts";
import { unitEnvironment } from "../service/unit-environment.ts";
import { currentLink } from "../tool-copy/tool-versions.ts";
import type { Unit } from "./wiring.types.ts";
import { fakePortHost, LAUNCHER, oldCopy, SERVER, UID } from "./port-host-fixture.ts";

const HOME = "/home/alice";
const TOOL = join(HOME, ".atomaut", "tool");
const HOST = join(HOME, ".atomaut", "host.json");
const PLUGIN = "/u/herdr-web-ui";
const ID = "atomaut-terminal.service";

/**
 * A Linux machine with the terminal's unit registered, and an old copy of it on its port.
 * @param unit what differs from that
 * @param unit.enabled what systemd says of the unit at login
 * @param unit.active what systemd says of it now
 * @param unit.port the port the old copy was started with, when not the unit's
 * @param unit.isOurs false for a program on the port that is not a copy
 */
function machine(unit: Unit = {}) {
  const { enabled = "enabled", active = "failed", port, isOurs = true } = unit;
  const files = new Map<string, string>([
    [HOST, "{}"], ["/opt/bin/herdr", ""], [join(HOME, ".bun", "bin", "bun"), ""], [join(PLUGIN, "node_modules"), ""], [join(PLUGIN, "dist"), ""],
    [join(HOME, ".config", "herdr", "plugins.json"), JSON.stringify([{ plugin_id: "devswha.herdr-web-ui", plugin_root: PLUGIN }])],
  ]);
  const calls: string[] = [];
  const answers: Record<string, string> = { "is-enabled": enabled, "is-active": active, show: "" };
  const dependencies: ServiceDependencies = {
    platform: "linux", env: { PATH: "/usr/bin" }, home: HOME, uid: UID, node: "/opt/node/bin/node", toolRoot: currentLink(TOOL), commands: COMMANDS, user: "alice",
    exists: (path) => files.has(path), read: (path) => files.get(path) ?? null, write: (path, text) => { files.set(path, text); },
    run: (file, arguments_) => { calls.push([file, ...arguments_].join(" ")); return { status: 0, stdout: `${answers[arguments_[1] ?? ""] ?? ""}\n`, stderr: "" }; },
  };
  const terminal = unitFor("terminal", dependencies);
  files.set(terminal.path, terminal.text);
  const environment = { ...unitEnvironment(terminal, () => terminal.text), ...(port === undefined ? {} : { PORT: String(port) }) };
  const copy = oldCopy({ environment: isOurs ? environment : {} });
  const made = fakePortHost({ processes: [[LAUNCHER, copy], [SERVER, { ...copy, ppid: LAUNCHER }]] });
  const withHost: ServiceDependencies = { ...dependencies, portHost: made.host };
  const warned: string[] = [];
  const update = () => migrateInstall({ oldRoot: currentLink(TOOL), tool: TOOL, home: HOME, env: {}, services: withHost, hostPath: HOST, binDir: join(HOME, ".local", "bin"), warn: (line) => { warned.push(line); } });
  const restarts = () => calls.filter((call) => call.endsWith(`restart ${ID}`));
  return { deps: withHost, files, calls, warned, update, restarts, signals: made.signals, ports: made.ports };
}

test("HEY-296: an update frees the port and starts an enabled terminal that had failed, its failures forgotten first", () => {
  const made = machine();
  const lines = made.update();
  assert.deepEqual(made.signals, ["SIGTERM 100", "SIGKILL 101"]);
  assert.deepEqual(made.restarts(), [`systemctl --user restart ${ID}`]);
  assert.ok(made.calls.indexOf(`systemctl --user reset-failed ${ID}`) < made.calls.indexOf(`systemctl --user restart ${ID}`));
  assert.match(made.warned.join("\n"), /^atomaut update: ended the old terminal copy that held port 7318: pid 100/);
  assert.deepEqual(lines, [], "nothing is returned, so no service of the tool is restarted for it");
});

for (const [what, unit] of ([["stopped by `atomaut stop`", { enabled: "disabled", active: "inactive" }], ["stopped by hand", { active: "inactive" }]] as const)) {
  test(`HEY-296: an update leaves a terminal ${what} stopped, and ends nothing that would not be replaced`, () => {
    const made = machine(unit);
    made.update();
    assert.deepEqual([made.signals, made.restarts()], [[], []]);
  });
}

test("HEY-296: an update neither ends nor restarts over a program that is not the old copy, and says it off the returned lines", () => {
  const made = machine({ isOurs: false });
  const lines = made.update();
  assert.deepEqual([made.signals, made.restarts(), lines], [[], [], []]);
  assert.match(made.warned.join("\n"), /^atomaut update: port 7318 is held by pid 101 .* which was not ended: /);
});

test("HEY-296: a start ends the old copy before the unit is restarted", async () => {
  const made = machine();
  await startService("terminal", made.deps);
  assert.deepEqual(made.signals, ["SIGTERM 100", "SIGKILL 101"]);
  assert.equal(made.restarts().length, 1);
});

for (const [what, act] of ([["reload", reloadService], ["restart", restartService]] as const)) {
  test(`HEY-296: a ${what} ends it too, and restarts the unit whether or not there was one`, () => {
    const made = machine();
    act("terminal", made.deps);
    assert.deepEqual(made.signals, ["SIGTERM 100", "SIGKILL 101"]);
    act("terminal", made.deps);
    assert.equal(made.restarts().length, 2);
  });
}

test("HEY-296: the port asked about is the one the unit being started listens on", () => {
  const made = machine({ port: 7400 });
  made.files.set(HOST, JSON.stringify({ tickets: { terminal: "http://127.0.0.1:7400/?ws={workspace}&pane={pane}&view=terminal" } }));
  restartService("terminal", made.deps);
  assert.deepEqual(made.ports, [7400]);
  assert.deepEqual(made.signals, ["SIGTERM 100", "SIGKILL 101"]);
});

test("HEY-296: on macOS, and for another service, no port is read", () => {
  const made = machine();
  restartService("instance", made.deps);
  restartService("terminal", { ...made.deps, platform: "darwin", run: () => ({ status: 0, stdout: "", stderr: "" }) });
  assert.deepEqual(made.ports, []);
});

for (const [what, act] of ([["start", (dependencies: ServiceDependencies) => startService("terminal", dependencies)], ["reload", async (dependencies: ServiceDependencies) => reloadService("terminal", dependencies)]] as const)) {
  test(`HEY-296: a ${what} that the service manager refuses before the restart ends nothing, since nothing would replace the copy`, async () => {
    const made = machine();
    await assert.rejects(act({ ...made.deps, run: () => ({ status: 1, stdout: "", stderr: "Failed to connect to bus" }) }), /daemon-reload failed/);
    assert.deepEqual(made.signals, []);
  });
}
