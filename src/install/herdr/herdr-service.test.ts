// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `systemctl`, `launchctl`, `herdr` and the process list are recording stand-ins, and every unit is written into a temporary HOME
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { COMMANDS } from "../../commands.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createPool } from "../../ticket-mode/pool/pool.ts";
import { herdrServerCommand, herdrServiceOf } from "../../ticket-mode/pool/pool-herdr.ts";
import { emptyQueue } from "../../ticket-mode/queue-store/queue.ts";
import { parseTicketSettings } from "../../ticket-mode/settings/settings.ts";
import { cgroupPath, herdrPlace, isHerdrServer } from "./herdr-place.ts";
import type { HerdrPlace, PlaceReads } from "./herdr-place.types.ts";
import { startHerdr } from "./herdr-move.ts";
import type { MoveDependencies } from "./herdr-move.types.ts";
import { main, runAutoUpdateNow, SERVICE_NAMES, ServiceRefusal, startService, TOOL_SERVICES, unitFor, type RunResult, type ServiceDependencies } from "../service.ts";
import { programStandIns } from "../../ticket-mode/pool/fixtures/program-stand-ins.test.support.ts";
import type { MoverOptions, ServerProcess } from "./herdr-service.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";

const done = (stdout = ""): RunResult => ({ status: 0, stdout, stderr: "" });

/** The services `unitFor` writes on a Linux host: the listener is a macOS service, and `listener-service.test.ts` checks its plist. */
const LINUX_SERVICES = SERVICE_NAMES.filter((service) => service !== "listener");

/**
 * The unit text with the section `[Unit]` and the `[Service]` lines, as systemd reads them.
 * @param text the unit's text
 */
const lines = (text: string) => text.split("\n");

/**
 * The `Environment=` lines of a unit `text`, sorted in code-unit order.
 * @param text the unit's text
 */
const environmentLines = (text: string): string[] => lines(text).filter((line) => line.startsWith("Environment=")).toSorted(compareCodeUnits);

test("the herdr unit runs `herdr --session <s> server` with the instance's environment and the agent-org home as its working directory", () => {
  const { services, home } = setup();
  const herdr = unitFor("herdr", services);
  const instance = unitFor("instance", services);
  assert.equal(herdr.id, "atomaut-herdr.service");
  assert.match(herdr.text, /^ExecStart="\/opt\/bin\/herdr" "--session" "work" "server"$/m, "an absolute path: a unit gets no login shell's PATH");
  assert.match(herdr.text, new RegExp(`^WorkingDirectory=${join(home, ".atomaut").replaceAll('.', String.raw`\.`)}$`, "m"), "never a tool folder: a version folder can be pruned under it");
  assert.deepEqual(environmentLines(herdr.text), environmentLines(instance.text), "every pane's shell inherits the server's environment, which was the instance's");
  assert.match(herdr.text, /^Restart=on-failure$/m);
  assert.doesNotMatch(herdr.text, /^KillMode=/m, "the default KillMode: stopping the unit stops its panes, and nothing else does");
  assert.equal(unitFor("herdr", setup("darwin").services).id, "io.github.atomaut.herdr", "launchd carries the same service");
});

test("the herdr unit is refused, naming the fix, when herdr is not on PATH", () => {
  const { services, files } = setup();
  files.delete("/opt/bin/herdr");
  assert.throws(() => unitFor("herdr", services), (error: Error) => error.message === "the herdr service runs `herdr`, and this machine has none on PATH. Run `atomaut onboard`, which installs herdr 0.9.3, then start the herdr service again.");
});

test("the instance and the terminal Want= and start After= herdr, and no unit names it in Requires=, BindsTo= or PartOf=", () => {
  const { services, files } = setup();
  files.set(join(services.home, ".config", "herdr", "plugins.json"), JSON.stringify([{ plugin_id: "devswha.herdr-web-ui", plugin_root: "/opt/plugin" }]));
  for (const name of ["instance", "terminal"] as const) assertStartsAfterHerdr(name, unitFor(name, services).text);
  for (const name of LINUX_SERVICES) {
    const unit = unitFor(name, services);
    for (const text of [unit.text, unit.companion?.text ?? ""]) {
      assert.doesNotMatch(text, /^(Requires|BindsTo|PartOf|Requisite|Upholds)=.*herdr/m, `${name}: a restart of it must not reach herdr`);
      assert.doesNotMatch(text, /^(Requires|BindsTo|PartOf)=.*atomaut-instance/m, `${name}: nothing hangs on the instance's restart either`);
    }
  }
  assert.doesNotMatch(unitFor("ui", services).text, /atomaut-herdr/, "the ui does not need herdr");
});

function assertStartsAfterHerdr(name: string, text: string): void {
  assert.match(text, /^Wants=atomaut-herdr.service$/m, `${name} starts herdr`);
  assert.match(text, /^After=network-online\.target atomaut-herdr.service$/m, `${name} starts after herdr`);
}

test("herdr is not a service an update restarts", () => {
  assert.equal((TOOL_SERVICES as readonly string[]).includes("herdr"), false);
  assert.deepEqual([...TOOL_SERVICES], ["instance", "ui", "listener"]);
  assert.ok((SERVICE_NAMES as readonly string[]).includes("herdr"));
});

test("starting herdr STARTS the unit and never restarts it, on systemd and on launchd; restarting the instance never names it", async () => {
  const { services, calls } = setup();
  await startService("herdr", services);
  const lift = "systemctl --user set-property --runtime agent-org-runs.slice MemoryMax=infinity MemorySwapMax=infinity";
  const weigh = "systemctl --user set-property --runtime agent.slice CPUWeight=25 IOWeight=25";
  assert.deepEqual(calls, ["systemctl --user daemon-reload", lift, weigh, "systemctl --user enable atomaut-herdr.service", "systemctl --user reset-failed atomaut-herdr.service", "systemctl --user start atomaut-herdr.service"]);
  calls.length = 0;
  await startService("instance", services);
  assert.equal(calls.some((call) => call.includes("herdr")), false, "starting the instance names no herdr call: the Wants= does it");
  const loaded = setup("darwin");
  loaded.services = { ...loaded.services, run: (file, arguments_) => { loaded.calls.push([file, ...arguments_].join(" ")); return done("state = running\n"); } };
  await startService("herdr", loaded.services);
  assert.equal(loaded.calls.some((call) => call.includes("bootout")), false, "a loaded herdr job is left loaded: booting it out ends every pane");
});

test("ensureSession starts the herdr unit when it is registered, and never spawns a server or calls systemd-run", async () => {
  const root = temporaryDirectory("session-");
  const settings = parseTicketSettings({ clones: { a: "/r/a" }, stateDir: root });
  const { services, files, calls } = setup();
  files.set(unitFor("herdr", services).path, "registered");
  let isUp = false;
  const fake = createFakeTracker();
  const spawned: string[] = [];
  let queue = emptyQueue(1);
  const pool = createPool({ get: () => queue, set: (next) => { queue = next; } }, {
    settings, source: { assigned: fake.assigned, read: fake.read, download: fake.download, keywords: fake.keywords }, codeHost: createFakeCodeHost(), ...programStandIns(), hook: { node: "n", bin: "b" },
    herdr: () => { if (!isUp) throw new Error("server_not_running"); return JSON.stringify({ result: { workspaces: [] } }); },
    wait: async () => { isUp = true; }, herdrService: herdrServiceOf(services), startServer: (session) => { spawned.push(session); },
  });
  await pool.ensureSession();
  assert.deepEqual(calls.filter((call) => !call.includes("is-active")), ["systemctl --user start atomaut-herdr.service"]);
  assert.deepEqual(spawned, [], "the instance never spawns the server beside the unit");
  assert.equal(calls.some((call) => call.includes("systemd-run")), false);
});

test("a machine with no herdr service spawns the server directly as before, and the command carries no systemd-run", async () => {
  assert.deepEqual(herdrServerCommand("tickets"), { file: "herdr", args: ["--session", "tickets", "server"] });
  const root = temporaryDirectory("session-");
  const settings = parseTicketSettings({ clones: { a: "/r/a" }, stateDir: root });
  const { services, calls } = setup();
  let isUp = false;
  const spawned: string[] = [];
  const fake = createFakeTracker();
  let queue = emptyQueue(1);
  const pool = createPool({ get: () => queue, set: (next) => { queue = next; } }, {
    settings, source: { assigned: fake.assigned, read: fake.read, download: fake.download, keywords: fake.keywords }, codeHost: createFakeCodeHost(), ...programStandIns(), hook: { node: "n", bin: "b" },
    herdr: () => { if (!isUp) throw new Error("server_not_running"); return JSON.stringify({ result: { workspaces: [] } }); },
    wait: async () => { isUp = true; }, herdrService: herdrServiceOf(services), startServer: (session) => { spawned.push(session); },
  });
  await pool.ensureSession();
  assert.deepEqual(spawned, ["tickets"]);
  assert.deepEqual(calls.filter((call) => call.includes("start")), []);
});

const server = (pid: number, session = "work") => ({ pid, argv: ["/opt/bin/herdr", "--session", session, "server"] });

/** The cgroup of each unit the test's machine runs. */
const UNIT_CGROUPS: Readonly<Record<string, string>> = { "atomaut-herdr.service": "/app.slice/atomaut-herdr.service", "atomaut-instance.service": "/app.slice/atomaut-instance.service" };

function reads(cgroups: Record<number, string>, procs: readonly ServerProcess[] = Object.keys(cgroups).map((pid) => server(Number(pid)))): PlaceReads {
  return {
    platform: "linux", session: "work", processes: () => procs, cgroupOf: (pid) => cgroups[pid] ?? null, unitCgroup: (unit) => UNIT_CGROUPS[unit] ?? "",
    groupOf: () => null, jobPid: () => null,
  };
}

test("a herdr server in atomaut-herdr.service is the unit's, one in the instance's cgroup is the instance's, and any other cgroup is elsewhere", () => {
  assert.deepEqual(herdrPlace(reads({ 10: "/app.slice/atomaut-herdr.service" })), { kind: "unit", where: "/app.slice/atomaut-herdr.service" });
  assert.deepEqual(herdrPlace(reads({ 10: "/app.slice/atomaut-instance.service" })), { kind: "instance", where: "/app.slice/atomaut-instance.service" });
  assert.deepEqual(herdrPlace(reads({ 10: "/app.slice/agent-org-herdr-work.scope" })), { kind: "elsewhere", where: "/app.slice/agent-org-herdr-work.scope" }, "the old transient scope is not the service");
  assert.equal(herdrPlace(reads({ 10: "/app.slice/atomaut-instance.service/herdr" })).kind, "instance", "a cgroup inside the instance's");
  assert.equal(herdrPlace(reads({ 10: "/app.slice/atomaut-instance.service.d" })).kind, "elsewhere", "the sibling .d is not inside it");
  assert.deepEqual(herdrPlace(reads({}, [])), { kind: "none" });
  const otherSession = reads({ 10: "/x" }, [server(10, "other")]);
  assert.deepEqual(herdrPlace(otherSession), { kind: "none" }, "another session's server is not this one's");
  assert.equal(herdrPlace(reads({ 10: "/app.slice/atomaut-herdr.service", 11: "/app.slice/atomaut-instance.service" })).kind, "instance", "the worst place of several servers is the one reported");
  assert.equal(isHerdrServer(["/usr/bin/herdr", "--session", "work", "server"], "work"), true);
  const unknown = herdrPlace({ ...reads({ 10: "x" }), cgroupOf: () => null });
  assert.equal(unknown.kind, "unknown");
});

test("a cgroup path is the `0::` line of /proc/<pid>/cgroup, a host with only v1 lines has none, and a server is found by its argument vector", () => {
  assert.equal(cgroupPath("0::/user.slice/app.slice/atomaut-herdr.service\n"), "/user.slice/app.slice/atomaut-herdr.service");
  assert.equal(cgroupPath("12:cpu:/user.slice\n11:memory:/user.slice\n"), null);
  assert.equal(isHerdrServer(["herdr", "server", "--session", "org"], "org"), true);
  assert.equal(isHerdrServer(["grep", "herdr", "--session", "tickets", "server"], "tickets"), false, "a program that only names herdr");
  assert.equal(isHerdrServer(["herdr", "--session", "tickets", "agent", "list"], "tickets"), false, "a client, not the server");
});

/** The launchd jobs of the test's Mac: the herdr job and the instance job. */
const HERDR_JOB = 70;
const INSTANCE_JOB = 77;

function darwin(herdrGroup: number | null): PlaceReads {
  const groups: Record<number, number> = { [HERDR_JOB]: 41, [INSTANCE_JOB]: 40 };
  return {
    platform: "darwin", session: "work", processes: () => [server(3655)], cgroupOf: () => null, unitCgroup: () => null,
    groupOf: (pid) => (pid === 3655 ? herdrGroup : groups[pid] ?? null),
    jobPid: (label) => (label.endsWith("herdr") ? HERDR_JOB : INSTANCE_JOB),
  };
}

test("on macOS a herdr server in the herdr job's group is the unit's, one in the instance job's group is the instance's, and any other is elsewhere", () => {
  assert.equal(herdrPlace(darwin(41)).kind, "unit");
  assert.equal(herdrPlace(darwin(40)).kind, "instance");
  assert.deepEqual(herdrPlace(darwin(999)), { kind: "elsewhere", where: "process group 999" });
  assert.equal(herdrPlace(darwin(null)).kind, "unknown", "a group that cannot be read is not the unit's");
  assert.equal(herdrPlace({ ...darwin(41), platform: "win32" }).kind, "unknown");
});

/**
 * Whether the command starts the herdr unit's server, on systemd or on launchd. The unit's own start puts the server in the unit, as launchd and systemd do, and the move's last step waits for that.
 * @param file the program the command runs
 * @param arguments_ its arguments
 */
const isStartingUnit = (file: string, arguments_: string[]): boolean => (file === "systemctl" && arguments_.includes("start")) || (file === "launchctl" && arguments_[0] === "bootstrap");

function mover(place: HerdrPlace, options: MoverOptions = {}) {
  const { services, files, calls } = setup();
  let current = place;
  const run: ServiceDependencies["run"] = (file, arguments_) => {
    calls.push([file, ...arguments_].join(" "));
    if (file === "herdr" && arguments_.includes("stop")) current = { kind: "none" };
    if (isStartingUnit(file, arguments_)) current = { kind: "unit", where: "/app.slice/atomaut-herdr.service" };
    return done();
  };
  const wired: ServiceDependencies = { ...services, run };
  const dependencies: MoveDependencies = {
    services: wired, liveRuns: () => (options.live === undefined ? 2 : (options.live === false ? null : options.live)), placeOf: () => current, wait: async () => undefined,
  };
  return { deps: dependencies, calls, files };
}

function setup(platform: NodeJS.Platform = "linux") {
  const home = temporaryDirectory("svc-");
  const files = new Map<string, string>([[join(home, ".atomaut", "host.json"), JSON.stringify({ tickets: { herdrSession: "work" } })], ["/opt/bin/herdr", ""], ["/opt/bin/bun", ""]]);
  const calls: string[] = [];
  const services: ServiceDependencies = {
    platform, env: { PATH: "/opt/bin:/usr/bin", GH_CONFIG_DIR: "/gh" }, home, uid: 501, node: "/opt/node/bin/node", toolRoot: join(home, ".atomaut", "tool", "current"), commands: COMMANDS, user: "alice",
    exists: (path) => files.has(path), read: (path) => files.get(path) ?? null, write: (path, text) => { files.set(path, text); },
    run: (file, arguments_) => { calls.push([file, ...arguments_].join(" ")); return done(); },
  };
  return { services, files, calls, home };
}

test("start herdr refuses while a server runs outside the unit, saying how many runs are live, and starts nothing", async () => {
  const { deps, calls } = mover({ kind: "instance", where: "/app.slice/atomaut-instance.service" }, { live: 2 });
  await assert.rejects(() => startHerdr({ move: false }, deps), (error: Error) => error instanceof ServiceRefusal
    && /runs outside atomaut-herdr.service \(\/app\.slice\/atomaut-instance.service\), and moving it ends every pane and agent in it: 2 runs are live/.test(error.message)
    && error.message.includes("atomaut start herdr --move"));
  assert.deepEqual(calls, []);
  const queueless = mover({ kind: "elsewhere", where: "/x.scope" }, { live: false });
  await assert.rejects(() => startHerdr({ move: false }, queueless.deps), /the queue cannot be read, so how many runs are live is not known/);
});

test("start herdr --move stops the server outside the unit and starts the unit", async () => {
  const { deps, calls } = mover({ kind: "elsewhere", where: "/app.slice/agent-org-herdr-work.scope" });
  const said: string[] = [];
  await startHerdr({ move: true }, deps, (line) => { said.push(line); });
  const stop = calls.indexOf("herdr --session work server stop");
  const start = calls.indexOf("systemctl --user start atomaut-herdr.service");
  assert.ok(stop !== -1 && start > stop, "the outside server is stopped first, then the unit is started");
  assert.ok(said.some((line) => line.includes("stopped the herdr server that ran outside the unit")));
});

test("start herdr with the server already in the unit starts it without stopping anything, and --move on such a host stops nothing either", async () => {
  const plain = mover({ kind: "unit", where: "/app.slice/atomaut-herdr.service" });
  await startHerdr({ move: false }, plain.deps);
  assert.equal(plain.calls.some((call) => call.includes("server stop")), false);
  const moved = mover({ kind: "unit", where: "/app.slice/atomaut-herdr.service" });
  await startHerdr({ move: true }, moved.deps);
  assert.equal(moved.calls.some((call) => call.includes("server stop")), false, "nothing outside the unit, so nothing to stop");
});

test("start herdr --move stops nothing when herdr will not stop, and starts no unit beside a server it could not stop", async () => {
  const { deps, calls } = mover({ kind: "instance", where: "/i" });
  const refusing: MoveDependencies = { ...deps, services: { ...deps.services, run: (file, arguments_) => { calls.push([file, ...arguments_].join(" ")); return file === "herdr" ? { status: 1, stdout: "", stderr: "boom" } : done(); } } };
  await assert.rejects(() => startHerdr({ move: true }, refusing), /herdr would not stop its server for session work: boom\. Nothing was started/);
  assert.equal(calls.some((call) => call.includes("systemctl")), false);
});

test("the start command takes --move for herdr only, and a start of herdr says so", async () => {
  const { deps } = mover({ kind: "none" });
  const out: string[] = [];
  const io = { log: (line: string) => { out.push(line); }, error: (line: string) => { out.push(line); } };
  assert.equal(await main(["start", "herdr"], deps.services, { out: io, moveDeps: deps }), 0);
  assert.ok(out.some((line) => line.startsWith("started the herdr service (systemd atomaut-herdr.service)")));
  assert.equal(await main(["start", "herdr", "--move"], deps.services, { out: io, moveDeps: deps }), 0);
  assert.ok(out.at(-1)?.startsWith("moved herdr into its service"), "--move ends on its own result line");
  assert.equal(await main(["start", "ui", "--move"], deps.services, { out: io, moveDeps: deps }), 2);
  assert.ok(out.some((line) => line.includes("--move is for `atomaut start herdr`")));
});

test("stopping herdr says it ends every pane and agent, and stopping the instance says nothing of the kind", async () => {
  const { services, files, calls } = setup();
  const out: string[] = [];
  const io = { log: (line: string) => { out.push(line); }, error: (line: string) => { out.push(line); } };
  files.set(unitFor("herdr", services).path, "registered");
  files.set(unitFor("instance", services).path, "registered");
  assert.equal(await main(["stop", "herdr"], services, { out: io }), 0);
  assert.ok(calls.some((call) => call.endsWith("disable --now atomaut-herdr.service")));
  assert.match(out.at(-1) ?? "", /^stopped the herdr service; every pane and agent it held ended; it will not start at login until `atomaut start herdr`$/);
  assert.equal(await main(["stop", "instance"], services, { out: io }), 0);
  assert.doesNotMatch(out.at(-1) ?? "", /every pane/);
});

test("the drain's forced update is started without waiting for it, since it restarts the instance that asked", () => {
  const { services, calls } = setup();
  runAutoUpdateNow(services);
  assert.deepEqual(calls, ["systemctl --user reset-failed atomaut-auto-update.service", "systemctl --user start --no-block atomaut-auto-update.service"]);
});

test("start herdr --move registers the unit before it stops the server, so an instance that finds none in between starts the unit", async () => {
  const { deps, calls, files } = mover({ kind: "elsewhere", where: "/x.scope" });
  const unitPath = unitFor("herdr", deps.services).path;
  assert.equal(files.has(unitPath), false);
  const wired: MoveDependencies = { ...deps, services: { ...deps.services, run: (file, arguments_) => { if (file === "herdr") assert.equal(files.has(unitPath), true, "registered first"); return deps.services.run(file, arguments_); } } };
  await startHerdr({ move: true }, wired);
  assert.ok(calls.includes("herdr --session work server stop"));
});

test("on launchd a loaded herdr job that exited is started again by start, and a running one is left alone by a kickstart without -k", async () => {
  const loaded = setup("darwin");
  loaded.services = { ...loaded.services, run: (file, arguments_) => { loaded.calls.push([file, ...arguments_].join(" ")); return done("state = running\n"); } };
  await startService("herdr", loaded.services);
  assert.ok(loaded.calls.some((call) => call.startsWith("launchctl kickstart gui/") && !call.includes(" -k")));
});
