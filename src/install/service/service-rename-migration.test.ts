// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads the no-token declaration only from a line comment
// no-token: none -- the machine is a temporary HOME of real files and `systemctl`/`launchctl` are a recording stand-in; no token, key or GitHub call is made
/** The one-time unit rename migration: each service's old-named unit torn down and its new-named one written in its place, and herdr held while its runs are live */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { COMMANDS } from "../../commands.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { migrateRenamedUnits, startService, type ServiceDependencies } from "../service.ts";
import { migrateInstall } from "../tool-copy/tool-migrate.ts";
import { updatesOffPath } from "../update/update-safety.ts";
import { herdrServiceOf } from "../../ticket-mode/pool/pool-herdr.ts";
import type { Answer } from "./service-rename-migration.types.ts";


const SUCCEEDED: Answer = () => ({ status: 0, stdout: "", stderr: "" });

/**
 * A manager that says the service is not active: `is-active` answers inactive, and everything else succeeds.
 * @param file the program that was run
 * @param arguments_ the arguments it was run with
 */
const stopped: Answer = (file, arguments_) => (arguments_.includes("is-active") ? { status: 3, stdout: "inactive\n", stderr: "" } : SUCCEEDED(file, arguments_));
/**
 * A host whose process list cannot be read, with a launchd domain beside it.
 * @param file the program that was run
 * @param arguments_ the arguments it was run with
 */
const unreadable: Answer = (file, arguments_) => (file === "ps" ? { status: 1, stdout: "", stderr: "" } : launchdDomain()(file, arguments_));
/**
 * A herdr server outside this install's folder, with a launchd domain beside it.
 * @param file the program that was run
 * @param arguments_ the arguments it was run with
 */
const outside: Answer = (file, arguments_) => {
  if (file !== "ps") return launchdDomain()(file, arguments_);
  return { status: 0, stdout: arguments_.includes("pgid=") ? "4242\n" : "4242 herdr --session hey-280-fixture server\n", stderr: "" };
};

/**
 * A launchd domain stand-in: `print` answers whether a label is loaded, `bootout` unloads it and `bootstrap` loads it, so the migration's
 * register step sees what a manager that answers would.
 */
/** The label a unit file at `path` is named for: its file name without `.plist`, or the path itself. */
const labelOf = (path: string) => path.split("/").pop()?.replace(/\.plist$/, "") ?? path;

function launchdDomain(): Answer {
  const loaded = new Set<string>();
  return (file, arguments_) => {
    if (file !== "launchctl") return SUCCEEDED(file, arguments_);
    if (arguments_[0] === "print") return loaded.has(labelOf(String(arguments_[1]))) ? SUCCEEDED(file, arguments_) : { status: 3, stdout: "", stderr: "Could not find service" };
    if (arguments_[0] === "bootout") { loaded.delete(labelOf(String(arguments_[1]))); return SUCCEEDED(file, arguments_); }
    if (arguments_[0] === "bootstrap") { loaded.add(labelOf(String(arguments_[2]))); return SUCCEEDED(file, arguments_); }
    return SUCCEEDED(file, arguments_);
  };
}

/**
 * The machine over a temporary HOME: every unit is a real file there, `systemctl` and `launchctl` record and answer from `answer`, and the
 * host file is an empty object.
 * @param platform the service manager the machine runs
 * @param answer how the service manager answers
 */
function machine(platform: "linux" | "darwin" = "linux", answer: Answer = SUCCEEDED) {
  const home = temporaryDirectory("rename-migration-");
  const binDirectory = join(home, "bin");
  const hostFile = join(home, ".atomaut", "host.json");
  mkdirSync(binDirectory, { recursive: true });
  mkdirSync(dirname(hostFile), { recursive: true });
  mkdirSync(join(home, ".config", "systemd", "user"), { recursive: true });
  mkdirSync(join(home, "Library", "LaunchAgents"), { recursive: true });
  writeFileSync(hostFile, "{}\n");
  const calls: string[] = [];
  const services: ServiceDependencies = {
    platform, env: { PATH: `${binDirectory}:/usr/bin`, ATOMAUT_HOST: hostFile }, home, uid: 1000, node: "/opt/node/bin/node",
    toolRoot: join(home, ".atomaut", "tool", "current"), commands: COMMANDS, user: "alice",
    exists: existsSync,
    read: (path) => (existsSync(path) ? readFileSync(path, "utf8") : null),
    write: (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); },
    run: (file, arguments_) => { calls.push([file, ...arguments_].join(" ")); return answer(file, arguments_); },
  };
  const unitFile = (name: string) => join(home, ".config", "systemd", "user", name);
  const plistFile = (label: string) => join(home, "Library", "LaunchAgents", `${label}.plist`);
  return { home, services, calls, unitFile, plistFile };
}

test("on systemd, a service's old-named unit is stopped, the new-named one written and enabled, the old one disabled, the new one started, and only then the old file deleted", () => {
  const host = machine();
  writeFileSync(host.unitFile("agent-org-instance.service"), "[Service]\n");
  const lines = migrateRenamedUnits(host.services);
  assert.deepEqual(lines, ["moved instance from its old unit (agent-org-instance.service, io.github.agent-org.instance) to the new name, enabled and started"]);
  assert.deepEqual(host.calls, [
    "systemctl --user stop agent-org-instance.service",
    "systemctl --user daemon-reload",
    "systemctl --user enable atomaut-instance.service",
    "systemctl --user disable agent-org-instance.service",
    "systemctl --user reset-failed atomaut-instance.service",
    "systemctl --user restart atomaut-instance.service",
    "systemctl --user daemon-reload",
  ]);
  assert.equal(existsSync(host.unitFile("agent-org-instance.service")), false, "the old unit is gone");
  assert.match(readFileSync(host.unitFile("atomaut-instance.service"), "utf8"), /^Description=atomaut instance/m);
});

test("HEY-280: the old auto-update timer is stopped, and the old service, which may be running the update, never is", () => {
  const host = machine();
  writeFileSync(host.unitFile("agent-org-auto-update.timer"), "[Timer]\n");
  writeFileSync(host.unitFile("agent-org-auto-update.service"), "[Service]\n");
  migrateRenamedUnits(host.services);
  const stopped = host.calls.filter((call) => call.startsWith("systemctl --user stop "));
  assert.deepEqual(stopped, ["systemctl --user stop agent-org-auto-update.timer"]);
  assert.equal(existsSync(host.unitFile("agent-org-auto-update.timer")), false);
  assert.equal(existsSync(host.unitFile("agent-org-auto-update.service")), false);
  assert.ok(existsSync(host.unitFile("atomaut-auto-update.timer")), "the new timer takes its place");
});

test("a second run finds no old-named unit and stops, starts and writes nothing", () => {
  const host = machine();
  writeFileSync(host.unitFile("agent-org-watchdog.service"), "[Service]\n");
  writeFileSync(host.unitFile("agent-org-watchdog.timer"), "[Timer]\n");
  assert.equal(migrateRenamedUnits(host.services).length, 1);
  host.calls.length = 0;
  assert.deepEqual(migrateRenamedUnits(host.services), []);
  assert.deepEqual(host.calls, []);
});

test("herdr waits while runs are live, saying so on each pass, and migrates when the queue cannot be read", () => {
  const host = machine();
  writeFileSync(join(host.home, "bin", "herdr"), "");
  writeFileSync(host.unitFile("agent-org-herdr.service"), "[Service]\n");
  const warned: string[] = [];
  assert.deepEqual(migrateRenamedUnits(host.services, { liveRuns: () => 2, warn: (line) => { warned.push(line); } }), []);
  assert.match(warned[0] ?? "", /the herdr unit keeps its old name while 2 runs are live; it migrates on the next quiet update/);
  assert.equal(existsSync(host.unitFile("agent-org-herdr.service")), true, "the old unit stands while runs are live");
  assert.equal(existsSync(host.unitFile("atomaut-herdr.service")), false, "no second server beside it");
  assert.deepEqual(migrateRenamedUnits(host.services, { liveRuns: () => 1, warn: (line) => { warned.push(line); } }), []);
  assert.match(warned[1] ?? "", /while 1 run is live/);
  const moved = migrateRenamedUnits(host.services, { liveRuns: () => null });
  assert.deepEqual(moved, ["moved herdr from its old unit (agent-org-herdr.service, io.github.agent-org.herdr) to the new name, enabled and started"]);
  assert.equal(existsSync(host.unitFile("agent-org-herdr.service")), false);
  assert.match(readFileSync(host.unitFile("atomaut-herdr.service"), "utf8"), /^Description=herdr server/m);
  assert.ok(host.calls.includes("systemctl --user start atomaut-herdr.service"), "herdr is STARTED, never restarted");
});

test("on launchd, the old-named plist is booted out and deleted, and the new-named one takes its place", () => {
  const host = machine("darwin", launchdDomain());
  writeFileSync(host.plistFile("io.github.agent-org.instance"), "<plist/>\n");
  const warned: string[] = [];
  const lines = migrateRenamedUnits(host.services, { warn: (line) => { warned.push(line); } });
  assert.deepEqual(warned, []);
  assert.equal(lines.length, 1);
  assert.ok(host.calls.includes("launchctl bootout gui/1000/io.github.agent-org.instance"));
  assert.equal(existsSync(host.plistFile("io.github.agent-org.instance")), false);
  assert.ok(existsSync(host.plistFile("io.github.atomaut.instance")), "the new plist takes its place");
});

test("HEY-280: on launchd, the old job that runs the update is not booted out, and the next run, in the new job, removes its plist and is not ended either", () => {
  const host = machine("darwin", launchdDomain());
  const old = "io.github.agent-org.auto-update";
  writeFileSync(host.plistFile(old), "<plist/>\n");
  const warned: string[] = [];
  const runIn = (job: string) => migrateRenamedUnits({ ...host.services, env: { ...host.services.env, XPC_SERVICE_NAME: job } }, { warn: (line) => { warned.push(line); } });
  runIn(old);
  assert.equal(host.calls.includes(`launchctl bootout gui/1000/${old}`), false);
  assert.ok(existsSync(host.plistFile(old)));
  assert.ok(host.calls.includes(`launchctl bootstrap gui/1000 ${host.plistFile("io.github.atomaut.auto-update")}`), "the new job is loaded");
  assert.match(warned.join("\n"), /io\.github\.agent-org\.auto-update is the job running this update, so it was not unloaded; the next update removes it/);
  assert.ok(host.calls.includes(`launchctl disable gui/1000/${old}`), "it does not return at the next login");
  host.calls.length = 0;
  assert.deepEqual(runIn(old), [], "another tick of the old job renames nothing again");
  assert.equal(host.calls.some((call) => /kickstart|bootstrap/.test(call)), false);
  host.calls.length = 0;
  runIn("io.github.atomaut.auto-update");
  assert.equal(existsSync(host.plistFile(old)), false);
  assert.ok(host.calls.includes(`launchctl bootout gui/1000/${old}`));
  assert.deepEqual(host.calls.filter((call) => /bootout|kickstart/.test(call) && call.includes("io.github.atomaut")), [], "nothing ends the job the update runs in");
});

test("a bootout the manager answers not-loaded goes on, and any other refusal is said and leaves the old plist standing", () => {
  const domain = launchdDomain();
  const notLoaded: Answer = (file, arguments_) => (file === "launchctl" && arguments_[0] === "bootout" && String(arguments_[1]).includes("agent-org")
    ? { status: 3, stdout: "", stderr: "Could not find service" } : domain(file, arguments_));
  const host = machine("darwin", notLoaded);
  writeFileSync(host.plistFile("io.github.agent-org.ui"), "<plist/>\n");
  assert.equal(migrateRenamedUnits(host.services).length, 1, "the job that was never running is not a refusal");
  assert.equal(existsSync(host.plistFile("io.github.agent-org.ui")), false);
  const refused = machine("darwin", (file) => (file === "launchctl" ? { status: 5, stdout: "", stderr: "Boot-out failed: 5" } : SUCCEEDED(file, [])));
  writeFileSync(refused.plistFile("io.github.agent-org.ui"), "<plist/>\n");
  const warned: string[] = [];
  assert.deepEqual(migrateRenamedUnits(refused.services, { warn: (line) => { warned.push(line); } }), []);
  assert.match(warned[0] ?? "", /the unit rename for ui was not finished: launchctl bootout gui\/1000\/io\.github\.agent-org\.ui failed/);
  assert.equal(existsSync(refused.plistFile("io.github.agent-org.ui")), true, "nothing is deleted under a refusal");
  assert.equal(existsSync(refused.plistFile("io.github.atomaut.ui")), false, "and no new plist stands beside it");
});

test("the new unit carries the old unit's PATH and GH_CONFIG_DIR, so what `atomaut start` gave the unit beats the shell that runs the migration", () => {
  const host = machine();
  writeFileSync(host.unitFile("agent-org-instance.service"), "[Service]\nEnvironment=\"PATH=/old/bin:/usr/bin\"\nEnvironment=\"GH_CONFIG_DIR=/old/gh\"\n");
  migrateRenamedUnits({ ...host.services, env: { ...host.services.env, PATH: "/shell/bin" } });
  const text = readFileSync(host.unitFile("atomaut-instance.service"), "utf8");
  assert.match(text, /^Environment="PATH=\/old\/bin:\/usr\/bin"$/m);
  assert.match(text, /^Environment="GH_CONFIG_DIR=\/old\/gh"$/m);
  assert.doesNotMatch(text, /\/shell\/bin/, "the shell's PATH does not reach the unit");
});

test("HEY-280: a new unit that will not start leaves the old one disabled, so a reboot does not start both, and its file for the next run", () => {
  const host = machine("linux", (file, arguments_) => (arguments_.includes("restart") ? { status: 1, stdout: "", stderr: "refused" } : SUCCEEDED(file, arguments_)));
  writeFileSync(host.unitFile("agent-org-instance.service"), "[Service]\n");
  assert.deepEqual(migrateRenamedUnits(host.services, { warn: () => undefined }), []);
  assert.ok(host.calls.includes("systemctl --user disable agent-org-instance.service"));
  assert.equal(existsSync(host.unitFile("agent-org-instance.service")), true);
});

test("HEY-280: an update run inside an old unit, as in a herdr pane, does not stop that unit, and says so", () => {
  const host = machine();
  writeFileSync(host.unitFile("agent-org-instance.service"), "[Service]\n");
  const cgroup = "0::/user.slice/user@1000.service/app.slice/agent-org-instance.service\n";
  const warned: string[] = [];
  const inside = { ...host.services, read: (path: string) => (path === "/proc/self/cgroup" ? cgroup : host.services.read(path)) };
  assert.deepEqual(migrateRenamedUnits(inside, { warn: (line) => { warned.push(line); } }), []);
  assert.deepEqual(host.calls, []);
  assert.match(warned.join(','), /runs inside the old instance unit/);
  const mac = machine("darwin", launchdDomain());
  writeFileSync(mac.plistFile("io.github.agent-org.instance"), "<plist/>\n");
  const inJob = { ...mac.services, env: { ...mac.services.env, XPC_SERVICE_NAME: "io.github.agent-org.instance" } };
  assert.deepEqual(migrateRenamedUnits(inJob, { warn: () => undefined }), []);
  assert.deepEqual(mac.calls, []);
});

test("HEY-280: on launchd, a start from a shell that inherited the service's job name still loads the job", async () => {
  const mac = machine("darwin", launchdDomain());
  const start = () => startService("instance", { ...mac.services, env: { ...mac.services.env, XPC_SERVICE_NAME: "io.github.atomaut.instance" } });
  await start();
  assert.ok(mac.calls.includes(`launchctl bootstrap gui/1000 ${mac.plistFile("io.github.atomaut.instance")}`));
  mac.calls.length = 0;
  await start();
  assert.ok(mac.calls.includes("launchctl kickstart -k gui/1000/io.github.atomaut.instance"), "and restarts one that is loaded");
});

test("HEY-280: herdr waits for live runs when its old unit is stopped and its server runs outside it, or where it runs cannot be told", () => {
  const [none, unknown, elsewhere] = [machine("linux", stopped), machine("darwin", unreadable), machine("darwin", outside)];
  for (const { home, services } of [none, unknown, elsewhere]) {
    writeFileSync(join(home, "bin", "herdr"), "");
    services.write(services.env.ATOMAUT_HOST ?? "", JSON.stringify({ tickets: { herdrSession: "hey-280-fixture" } }));
  }
  writeFileSync(none.unitFile("agent-org-herdr.service"), "[Service]\n");
  for (const held of [unknown, elsewhere]) writeFileSync(held.plistFile("io.github.agent-org.herdr"), "<plist/>\n");
  const options = { liveRuns: () => 1, warn: () => undefined };
  assert.equal(migrateRenamedUnits(none.services, options).length, process.platform === "linux" ? 1 : 0, "no server at all: nothing to hold");
  assert.deepEqual(migrateRenamedUnits(unknown.services, options), []);
  assert.deepEqual(migrateRenamedUnits(elsewhere.services, options), []);
  assert.equal(migrateRenamedUnits(elsewhere.services, { ...options, liveRuns: () => 0 }).length, 1, "with no run live it is renamed");
});

test("HEY-280: while herdr is held in its old unit, the instance starts that unit and spawns no server of its own", () => {
  const host = machine();
  writeFileSync(join(host.home, "bin", "herdr"), "");
  const service = herdrServiceOf(host.services);
  assert.equal(service.registered(), false);
  writeFileSync(host.unitFile("agent-org-herdr.service"), "[Service]\n");
  assert.equal(service.registered(), true);
  service.start();
  assert.equal(host.calls.at(-1), "systemctl --user start agent-org-herdr.service");
  writeFileSync(host.unitFile("atomaut-herdr.service"), "[Service]\n");
  service.start();
  assert.equal(host.calls.at(-1), "systemctl --user start atomaut-herdr.service");
});

test("a stop that fails is a refusal: the old unit is not deleted under it, and no new unit stands beside it", () => {
  const host = machine("linux", (file, arguments_) => (arguments_.includes("stop") ? { status: 1, stdout: "", stderr: "Failed to stop agent-org-instance.service" } : SUCCEEDED(file, arguments_)));
  writeFileSync(host.unitFile("agent-org-instance.service"), "[Service]\n");
  const warned: string[] = [];
  assert.deepEqual(migrateRenamedUnits(host.services, { warn: (line) => { warned.push(line); } }), []);
  assert.match(warned[0] ?? "", /the unit rename for instance was not finished: systemctl --user stop agent-org-instance\.service failed/);
  assert.equal(existsSync(host.unitFile("agent-org-instance.service")), true, "the old unit keeps running");
  assert.equal(existsSync(host.unitFile("atomaut-instance.service")), false);
});

test("HEY-280: a start of the auto-update does not stop its old service either", async () => {
  const host = machine();
  writeFileSync(host.unitFile("agent-org-auto-update.service"), "[Service]\n");
  await startService("auto-update", host.services);
  assert.equal(host.calls.includes("systemctl --user stop agent-org-auto-update.service"), false);
  assert.equal(existsSync(host.unitFile("agent-org-auto-update.service")), false, "its file goes while it runs");
});

test("a start tears an old-named unit down, so a start on a machine that has not run the migration cannot register the service twice", async () => {
  const host = machine();
  writeFileSync(host.unitFile("agent-org-instance.service"), "[Service]\n");
  await startService("instance", host.services);
  assert.equal(existsSync(host.unitFile("agent-org-instance.service")), false, "the old unit is gone");
  assert.ok(existsSync(host.unitFile("atomaut-instance.service")), "the new one is written");
  assert.ok(host.calls.includes("systemctl --user enable atomaut-instance.service"));
});

test("an update that carries the rename migrates the old-named unit and the new one runs through `current` with its settings", () => {
  const host = machine();
  const tool = join(host.home, ".atomaut", "tool");
  writeFileSync(host.unitFile("agent-org-instance.service"), "[Service]\n");
  const lines = migrateInstall({
    oldRoot: join(tool, "versions", "v0.1.0"), tool, home: host.home, env: host.services.env, services: host.services,
    hostPath: join(host.home, ".atomaut", "host.json"), binDir: join(host.home, "bin"),
  });
  assert.deepEqual(lines, ["moved instance from its old unit (agent-org-instance.service, io.github.agent-org.instance) to the new name, enabled and started"]);
  assert.equal(existsSync(host.unitFile("agent-org-instance.service")), false);
  assert.match(readFileSync(host.unitFile("atomaut-instance.service"), "utf8"), /^OOMScoreAdjust=100$/m, "the new unit carries the board's OOM setting");
  assert.match(readFileSync(host.unitFile("atomaut-instance.service"), "utf8"), /ExecStart=.*tool\/current/, "it runs through the `current` link");
});

test("HEY-280: the rename leaves an auto-update that a person turned off, so an update they run by hand does not turn it on", () => {
  const host = machine();
  writeFileSync(host.unitFile("agent-org-auto-update.service"), "[Service]\n");
  writeFileSync(updatesOffPath(host.services.env, host.home), "off\n");
  assert.deepEqual(migrateRenamedUnits(host.services), []);
  assert.deepEqual(host.calls, ["systemctl --user is-active agent-org-auto-update.timer"]);
  assert.equal(existsSync(host.unitFile("agent-org-auto-update.service")), true);
});

test("HEY-280: an auto-update marked as off whose old timer still runs is renamed", () => {
  const host = machine("linux", (_file, arguments_) => ({ status: 0, stdout: arguments_[1] === "is-active" ? "active\n" : "", stderr: "" }));
  writeFileSync(host.unitFile("agent-org-auto-update.timer"), "[Timer]\n");
  writeFileSync(updatesOffPath(host.services.env, host.home), "off\n");
  assert.equal(migrateRenamedUnits(host.services).length, 1);
  assert.equal(existsSync(host.unitFile("agent-org-auto-update.timer")), false);
});
