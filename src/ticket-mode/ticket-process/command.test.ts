/** HEY-261: `atomaut process` starts, lists, restarts and stops the processes of the caller's own ticket, and of no other */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { main } from "./command.ts";
import type { ListedProcess, RunOptions } from "./command.types.ts";
import { KILLED } from "./end-others.ts";
import type { ProcessMachine } from "./machine.types.ts";
import { fakeMachine, HOUR, MINUTE, recorded, specWith, START, stateWith } from "./process.test.support.ts";
import { processDirectory, readSpec, readState, ticketFilesDirectory, writeKill, writeState } from "./record.ts";

const WEB = "atomaut-ticket-HEY_1-web.service";
const START_WEB = ["start", "--name=web", "--limit=6h", "--port=8080", "--", "node", "server.mjs", "--name=inner"];

/** A start and then a restart of `web` from a shell with `environment`. */
async function startedAndRestarted(environment: Record<string, string>) {
  const made = runOf({ env: environment });
  assert.equal(await made.run(...START_WEB), 0, made.said.join("\n"));
  assert.equal(await made.run("restart", "web"), 0, made.said.join("\n"));
  return made;
}

/**
 * The command for a run of HEY-1, on a machine changed by `over`, with `env` in its shell, whose supervisor writes `launchedAs` as it starts; HEY-2 is a ticket of the same board.
 * @param options what the machine, the start and the environment are changed to
 */
function runOf(options: RunOptions = {}) {
  const { over = {}, launchedAs = "running", env: environment = {} } = options;
  const stateDirectory = temporaryDirectory("ticket-process-");
  const cwd = temporaryDirectory("ticket-process-cwd-");
  for (const key of ["HEY-1", "HEY-2"]) mkdirSync(ticketFilesDirectory(stateDirectory, key), { recursive: true });
  const made = fakeMachine(over, (directory) => writeState(directory, { ...present(readState(directory), "the state read from the directory"), status: launchedAs, detail: launchedAs === "failed" ? "exit 1" : "" }));
  const said: string[] = [];
  const say = (line: string): void => void said.push(line);
  const dependencies = { env: { ATOMAUT_TICKET: "HEY-1", PATH: "/bin", HOME: "/home/me", ...environment }, cwd, stateDir: stateDirectory, machine: made.machine, out: say, err: say };
  const directoryOf = (name: string): string => processDirectory(ticketFilesDirectory(stateDirectory, "HEY-1"), name);
  return { ...made, stateDir: stateDirectory, cwd, said, directoryOf, run: (...argv: string[]) => main(argv, dependencies) };
}

test("HEY-261: start records what was asked, starts a unit of the ticket's own, and says where its log is", async () => {
  const made = runOf();
  assert.equal(await made.run(...START_WEB), 0, made.said.join("\n"));
  assert.deepEqual([...made.live], [WEB]);
  const spec = present(readSpec(made.directoryOf("web")), "the spec of the web process");
  assert.deepEqual([spec.command, spec.dir, spec.ports, spec.deadline], [["node", "server.mjs", "--name=inner"], made.cwd, [8080], START + 6 * HOUR]);
  assert.match(made.said[0], /^web is running, until .*\nunit atomaut-ticket-HEY_1-web\.service\nlog: atomaut process log web/);
});

test("HEY-261: the unit is outside every slice and unit that a restart ends, never restarts itself, and leaves no child behind", async () => {
  const made = runOf();
  await made.run(...START_WEB);
  const commandArguments = made.launched[0];
  for (const property of ["Restart=no", `RuntimeMaxSec=${6 * 3600 + 60}`, "KillMode=control-group", "TimeoutStopSec=20", "CollectMode=inactive-or-failed", "OOMPolicy=continue", "OOMScoreAdjust=500"]) assert.ok(commandArguments.includes(`--property=${property}`), property);
  assert.doesNotMatch(commandArguments.join(" "), /PartOf|--slice|--scope/);
});

test("HEY-261: a variable is passed by name, and its value is neither recorded nor on a command line", async () => {
  const made = runOf({ env: { API_KEY: "s3cret" } });
  assert.equal(await made.run("start", "--name=web", "--limit=30m", "--env=API_KEY", "--", "node", "x.mjs"), 0);
  assert.ok(made.launched[0].includes("--setenv=API_KEY"));
  const written = readFileSync(join(made.directoryOf("web"), "spec.json"), "utf8");
  assert.doesNotMatch(made.launched[0].join(" ") + written + made.said.join(""), /s3cret/);
});

testEach("HEY-261: start refuses what it cannot start, and starts nothing", [
  { name: "no limit", args: ["--name=web"], says: /--limit is needed/ },
  { name: "a limit over a day", args: ["--name=web", "--limit=25h"], says: /--limit is needed/ },
  { name: "a limit under a minute", args: ["--name=web", "--limit=0m"], says: /--limit is needed/ },
  { name: "a name that is a path", args: ["--name=../web", "--limit=1h"], says: /--name is needed/ },
  { name: "a port that is none", args: ["--name=web", "--limit=1h", "--port=http"], says: /--port must be a port number/ },
  { name: "a health address of another host", args: ["--name=web", "--limit=1h", "--health=http://example.com/"], says: /--health must be an http:/ },
  { name: "the ticket's own variable", args: ["--name=web", "--limit=1h", "--env=ATOMAUT_TICKET"], says: /--env may not name ATOMAUT_TICKET/ },
  { name: "the run's TMPDIR", args: ["--name=web", "--limit=1h", "--env=TMPDIR"], says: /--env may not name/ },
  { name: "a variable that is not set", args: ["--name=web", "--limit=1h", "--env=NOT_SET"], says: /NOT_SET is not set in this shell/ },
  { name: "a folder that is not there", args: ["--name=web", "--limit=1h", "--dir=/nonexistent"], says: /\/nonexistent is not a folder/ },
], async ({ args, says }) => {
  const made = runOf();
  assert.notEqual(await made.run("start", ...args, "--", "node", "x.mjs"), 0);
  assert.match(made.said.join("\n"), says);
  assert.deepEqual(made.launched, []);
});

test("HEY-261: a port in use is refused before anything starts, and the refusal names the ticket process that holds it", async () => {
  const made = runOf({ over: { portProblem: async (port) => `port ${port} is in use` } });
  recorded(made.stateDir, "HEY-2", { spec: specWith({ name: "pages" }) });
  made.live.add("atomaut-ticket-HEY_2-pages.service");
  assert.equal(await made.run(...START_WEB), 1);
  assert.deepEqual([made.said, made.launched], [["process: port 8080 is in use by HEY-2's process pages: nothing was started"], []]);
  assert.equal(readSpec(made.directoryOf("web")), null);
});

test("HEY-261: a port in use is not laid to a process whose unit is gone, though its record says it runs", async () => {
  const made = runOf({ over: { portProblem: async (port) => `port ${port} is in use` } });
  recorded(made.stateDir, "HEY-2", { spec: specWith({ name: "pages" }) });
  await made.run(...START_WEB);
  assert.deepEqual(made.said, ["process: port 8080 is in use: nothing was started"]);
});

test("HEY-261: of two starts of one name at once, one is refused, and the record stays the live one's", async () => {
  const made = runOf();
  const codes = await Promise.all([made.run(...START_WEB), made.run("start", "--name=web", "--limit=1h", "--", "node", "other.mjs")]);
  assert.deepEqual([codes, made.launched.length], [[0, 1], 1]);
  assert.match(made.said.join("\n"), /already has a live process web/);
  const webSpec = present(readSpec(made.directoryOf("web")), "the spec of the web process");
  const webState = present(readState(made.directoryOf("web")), "the state of the web process");
  assert.deepEqual([webSpec.limit, webState.status], ["6h", "running"]);
});

test("HEY-261: a start is refused while another call of the ticket holds its lock for longer than a stop takes", async () => {
  const made = runOf({ over: { lock: () => ({ holder: 42 }) } });
  assert.equal(await made.run(...START_WEB), 1);
  assert.match(made.said[0], /another `atomaut process` of this ticket is starting or stopping one \(pid 42\)/);
  assert.deepEqual([made.launched, made.clock.now - START], [[], 25_000]);
});

test("HEY-261: a start whose systemd-run was given up on, but whose unit lives, is a start", async () => {
  const made = runOf();
  const launch: ProcessMachine["launch"] = async (commandArguments) => { await made.machine.launch(commandArguments); throw new Error("timed out"); };
  const late = { env: { ATOMAUT_TICKET: "HEY-1" }, cwd: made.cwd, stateDir: made.stateDir, machine: { ...made.machine, launch }, out: () => {}, err: () => {} };
  assert.equal(await main(START_WEB, late), 0);
  const lateStartState = present(readState(made.directoryOf("web")), "the state of the web process");
  assert.equal(lateStartState.status, "running");
});

test("HEY-261: restart of an ended process is held to the most a ticket may have", async () => {
  const made = runOf();
  recorded(made.stateDir, "HEY-1", { state: stateWith({ status: "ended" }) });
  for (let at = 0; at < 8; at += 1) made.live.add(`atomaut-ticket-HEY_1-p${at}.service`);
  assert.equal(await made.run("restart", "web"), 1);
  assert.match(made.said[0], /already has 8 live processes/);
});

test("HEY-261: a name that lives is refused, and one that has ended is used again with its old log kept", async () => {
  const made = runOf();
  await made.run(...START_WEB);
  assert.equal(await made.run(...START_WEB), 1);
  assert.match(present(made.said.at(-1), "the last line the command said"), /already has a live process web: use `atomaut process restart web`/);
  writeFileSync(join(made.directoryOf("web"), "output.log"), "the first life\n");
  await made.run("stop", "web");
  assert.equal(await made.run(...START_WEB), 0);
  const firstLife = readFileSync(join(made.directoryOf("web"), "output.log.1"), "utf8");
  assert.equal(firstLife, "the first life\n");
});

test("HEY-261: a ticket has at most 8 live processes, and another ticket's do not count", async () => {
  const made = runOf();
  for (let at = 0; at < 8; at += 1) made.live.add(`atomaut-ticket-HEY_2-p${at}.service`);
  assert.equal(await made.run(...START_WEB), 0);
  for (let at = 1; at < 8; at += 1) made.live.add(`atomaut-ticket-HEY_1-p${at}.service`);
  assert.equal(await made.run("start", "--name=ninth", "--limit=1h", "--", "node", "x.mjs"), 1);
  assert.match(present(made.said.at(-1), "the last line the command said"), /already has 8 live processes/);
});

test("HEY-261: a process that failed is reported with the end of its log, and one that is only slow is left running", async () => {
  const failed = runOf({ launchedAs: "failed" });
  mkdirSync(failed.directoryOf("web"), { recursive: true });
  assert.equal(await failed.run(...START_WEB), 1);
  assert.match(failed.said[0], /^process: web is not running \(failed: exit 1\)/);
  const slow = runOf({ over: { accepts: async () => false } });
  assert.equal(await slow.run(...START_WEB), 0);
  assert.match(slow.said[0], /^web is not ready yet \(running\); it was left running/);
  assert.deepEqual([slow.clock.now - START, slow.live.has(WEB)], [MINUTE, true]);
});

test("HEY-261: where systemd's user manager does not answer, start says so and records nothing", async () => {
  const made = runOf({ over: { liveUnits: async () => { throw new Error("spawn systemctl ENOENT"); } } });
  assert.equal(await made.run(...START_WEB), 1);
  assert.match(made.said[0], /needs systemd's user manager, which does not answer here \(spawn systemctl ENOENT\)/);
  assert.equal(readSpec(made.directoryOf("web")), null);
});

test("HEY-261: a unit systemd refuses to start is recorded as stopped, with why, and never as one that lives", async () => {
  const made = runOf({ over: { launch: async () => { throw new Error("Unit already exists"); } } });
  assert.equal(await made.run(...START_WEB), 1);
  const { status, detail } = present(readState(made.directoryOf("web")), "the state of the web process");
  assert.deepEqual([status, detail], ["stopped", "systemd did not start it (Unit already exists)"]);
});

test("HEY-261: restart ends the process and starts it again as it was, with its failures forgotten and its deadline unmoved", async () => {
  const made = runOf();
  await made.run(...START_WEB);
  made.clock.now += HOUR;
  const stateBeforeRestart = present(readState(made.directoryOf("web")), "the state of the web process");
  writeState(made.directoryOf("web"), { ...stateBeforeRestart, failures: 2 });
  assert.equal(await made.run("restart", "web"), 0);
  assert.deepEqual([made.stopped, made.launched.length], [[WEB], 2]);
  const specAfterRestart = present(readSpec(made.directoryOf("web")), "the spec of the web process");
  assert.equal(specAfterRestart.deadline, START + 6 * HOUR);
  const stateAfterRestart = present(readState(made.directoryOf("web")), "the state of the web process");
  assert.equal(stateAfterRestart.failures, 0);
  assert.ok(made.launched[1].includes(`--property=RuntimeMaxSec=${5 * 3600 + 60}`), "only the time that is left");
});

test("HEY-261: restart works on a process that failed, and is refused once the limit has passed", async () => {
  const made = runOf();
  recorded(made.stateDir, "HEY-1", { state: stateWith({ status: "failed", failures: 4 }) });
  assert.equal(await made.run("restart", "web"), 0);
  made.clock.now = START + 6 * HOUR;
  assert.equal(await made.run("restart", "web"), 1);
  assert.match(present(made.said.at(-1), "the last line the command said"), /time limit \(6h\) has passed/);
});

test("HEY-261: stop ends the unit and records it, and says so of a process that has already ended", async () => {
  const made = runOf();
  await made.run(...START_WEB);
  assert.equal(await made.run("stop", "web"), 0);
  const stateAfterStop = present(readState(made.directoryOf("web")), "the state of the web process");
  assert.deepEqual([made.stopped, stateAfterStop.status], [[WEB], "stopped"]);
  assert.equal(await made.run("stop", "web"), 0);
  assert.equal(made.said.at(-1), "web had already ended (stopped)");
  assert.equal(made.stopped.length, 1);
});

test("HEY-473: stop and restart say of a process whose supervisor had to kill it that it was killed", async () => {
  const made = runOf();
  const stop: ProcessMachine["stop"] = async (unit) => {
    await made.machine.stop(unit);
    const stateBeforeKill = present(readState(made.directoryOf("web")), "the state of the web process");
    writeKill(made.directoryOf("web"), stateBeforeKill.begun, KILLED);
  };
  const said: string[] = [];
  const killing = { env: { ATOMAUT_TICKET: "HEY-1" }, cwd: made.cwd, stateDir: made.stateDir, machine: { ...made.machine, stop }, out: (line: string) => void said.push(line), err: () => {} };
  await main(START_WEB, killing);
  assert.equal(await main(["restart", "web"], killing), 0);
  assert.equal(said.at(-2), `web was ${KILLED}`);
  assert.equal(await main(["stop", "web"], killing), 0);
  assert.equal(said.at(-1), `web stopped, with 5h 59m left of its limit (${KILLED})`);
});

test("HEY-473: a stop that killed nothing says nothing of a kill, nor of what else its supervisor wrote as it began", async () => {
  const stop = async () => {
    const stateAtStop = present(readState(made.directoryOf("web")), "the state of the web process");
    writeState(made.directoryOf("web"), { ...stateAtStop, detail: "exit 1" });
  };
  const made = runOf({ over: { stop } });
  await made.run(...START_WEB);
  await made.run("stop", "web");
  assert.equal(made.said.at(-1), "web stopped, with 5h 59m left of its limit");
});

test("HEY-261: a stop that systemd refuses leaves the record as it was", async () => {
  const made = runOf({ over: { stop: async () => { throw new Error("Connection timed out"); } } });
  await made.run(...START_WEB);
  assert.equal(await made.run("stop", "web"), 1);
  const stateAfterRefusedStop = present(readState(made.directoryOf("web")), "the state of the web process");
  assert.equal(stateAfterRefusedStop.status, "running");
});

test("HEY-261: list shows how each process is, and one whose unit is gone as lost", async () => {
  const made = runOf();
  await made.run(...START_WEB);
  recorded(made.stateDir, "HEY-1", { spec: specWith({ name: "api", ports: [] }) });
  await made.run("list");
  assert.equal(made.said.at(-1), "api: lost\nweb: running, port 8080, 5h 59m left");
  await made.run("list", "--json");
  const listed: ListedProcess[] = JSON.parse(present(made.said.at(-1), "the last line the command said"));
  assert.deepEqual(listed.map(({ name, status }) => [name, status]), [["api", "lost"], ["web", "running"]]);
});

test("HEY-261: log prints the end of the output, over the file that was moved aside", async () => {
  const made = runOf();
  const directory = recorded(made.stateDir, "HEY-1");
  writeFileSync(join(directory, "output.log.1"), "one\ntwo\n");
  writeFileSync(join(directory, "output.log"), "three\n");
  assert.equal(await made.run("log", "web", "--lines=2"), 0);
  assert.equal(made.said.at(-1), "two\nthree");
});

testEach("HEY-261: a record that cannot be read is said, and never taken for no process", [
  { name: "list", argv: ["list"] },
  { name: "log", argv: ["log", "web"] },
  { name: "stop", argv: ["stop", "web"] },
], async ({ argv }) => {
  const made = runOf();
  writeFileSync(join(recorded(made.stateDir, "HEY-1"), "state.json"), "{");
  assert.equal(await made.run(...argv), 1);
  assert.match(made.said.join("\n"), /^process: .*web\/state\.json cannot be read: it does not hold a JSON object$/);
  assert.deepEqual(made.stopped, []);
});

testEach("HEY-261: another ticket's process is not found by its name, and nothing is called on the machine", [
  { name: "log", argv: ["log", "pages"] },
  { name: "restart", argv: ["restart", "pages"] },
  { name: "stop", argv: ["stop", "pages"] },
], async ({ argv }) => {
  const made = runOf();
  recorded(made.stateDir, "HEY-2", { spec: specWith({ name: "pages" }) });
  made.live.add("atomaut-ticket-HEY_2-pages.service");
  assert.equal(await made.run(...argv), 1);
  assert.match(made.said[0], /^process: HEY-1 has no process pages/);
  assert.deepEqual([made.stopped, made.launched], [[], []]);
});

testEach("HEY-261: a caller that is not the ticket's own run is refused, and nothing is called on the machine", [
  { name: "another ticket in ATOMAUT_TICKET, from this run's scope", env: { ATOMAUT_TICKET: "HEY-2" }, argv: ["stop", "pages"], says: /ATOMAUT_TICKET says HEY-2, but this run is another's/ },
  { name: "--ticket inside a run", env: {}, argv: ["stop", "pages", "--ticket=HEY-2"], says: /--ticket is not for a run/ },
  { name: "--ticket inside a run that dropped its variable", env: { ATOMAUT_TICKET: "" }, argv: ["stop", "pages", "--ticket=HEY-2"], says: /--ticket is not for a run/ },
  { name: "a run with no ticket of its own", env: { ATOMAUT_TICKET: "" }, argv: ["list"], says: /this run has no ticket of its own/ },
], async ({ env, argv, says }) => {
  const made = runOf({ env });
  recorded(made.stateDir, "HEY-2", { spec: specWith({ name: "pages" }) });
  made.live.add("atomaut-ticket-HEY_2-pages.service");
  assert.equal(await made.run(...argv), 1);
  assert.match(made.said[0], says);
  assert.deepEqual([made.stopped, made.launched], [[], []]);
});

test("HEY-261: the Owner's shell, in no run, names a ticket to list and stop, and may not start or restart for it", async () => {
  const made = runOf({ env: { ATOMAUT_TICKET: "" }, over: { callerUnit: () => null } });
  recorded(made.stateDir, "HEY-2", { spec: specWith({ name: "pages" }) });
  made.live.add("atomaut-ticket-HEY_2-pages.service");
  assert.equal(await made.run("restart", "pages", "--ticket=HEY-2"), 1);
  assert.equal(await made.run("stop", "pages", "--ticket=HEY-2"), 0);
  assert.deepEqual([made.stopped, made.launched], [["atomaut-ticket-HEY_2-pages.service"], []]);
  assert.equal(await made.run("list"), 1);
  assert.match(present(made.said.at(-1), "the last line the command said"), /name the ticket with --ticket=<KEY>/);
  assert.equal(await made.run("list", "--ticket=../HEY-2"), 1);
});

test("HEY-261: a run whose scope could not be made is judged by its variable alone", async () => {
  const made = runOf({ over: { callerUnit: () => null } });
  assert.equal(await made.run(...START_WEB), 0);
});

test("HEY-294: a ticket process gets no session bus, so its browser stays in its unit, unless the caller passes the variable", async () => {
  const off = runOf();
  await off.run(...START_WEB);
  assert.ok(off.launched[0].includes("--setenv=DBUS_SESSION_BUS_ADDRESS=disabled:"));
  const own = runOf({ env: { DBUS_SESSION_BUS_ADDRESS: "unix:path=/own" } });
  await own.run("start", "--name=web", "--limit=30m", "--env=DBUS_SESSION_BUS_ADDRESS", "--", "node", "x.mjs");
  assert.deepEqual(own.launched[0].filter((argument) => argument.includes("DBUS")), ["--setenv=DBUS_SESSION_BUS_ADDRESS"]);
});

test("HEY-387: the unit is given the runtime directory by name", async () => {
  const made = runOf({ env: { XDG_RUNTIME_DIR: "/run/user/7" } });
  await made.run("start", "--name=web", "--limit=30m", "--", "node", "x.mjs");
  assert.ok(made.launched[0].includes("--setenv=XDG_RUNTIME_DIR"));
});

const GH_ROUTING = { GH_CONFIG_DIR: "/home/me/workers/gh", ATOMAUT_GH_ROLE: "workers", HERDR_WORKSPACE_ID: "w9", HERDR_SOCKET_PATH: "/run/herdr/own.sock" };

test("HEY-711: a start and a restart give the unit the gh routing variables by name, and no value of them is written", async () => {
  const made = await startedAndRestarted(GH_ROUTING);
  assert.equal(made.launched.length, 2);
  for (const launched of made.launched) assert.deepEqual(Object.keys(GH_ROUTING).filter((name) => !launched.includes(`--setenv=${name}`)), []);
  const written = [...made.launched.flat(), readFileSync(join(made.directoryOf("web"), "spec.json"), "utf8"), ...made.said].join("\n");
  assert.deepEqual(Object.values(GH_ROUTING).filter((value) => value !== "workers" && written.includes(value)), []);
  assert.equal(written.includes("=workers"), false);
});

test("HEY-711: a gh routing variable the caller's shell does not have is left out, and nothing is refused for it", async () => {
  const made = await startedAndRestarted({});
  assert.deepEqual(made.launched.flat().filter((argument) => Object.keys(GH_ROUTING).some((name) => argument.includes(name))), []);
});

test("HEY-521: a command reaches the supervisor through spec.json alone, on a start and on a restart", async () => {
  const made = runOf();
  const script = "x=1; echo ${x}";
  const command = ["sh", "-c", script];
  assert.equal(await made.run("start", "--name=web", "--limit=1h", "--", ...command), 0, made.said.join("\n"));
  assert.equal(await made.run("restart", "web"), 0, made.said.join("\n"));
  const directory = made.directoryOf("web");
  assert.deepEqual(present(readSpec(directory), "the spec of the restarted process").command, command);
  assert.deepEqual(made.launched.map((commandArguments) => commandArguments.at(-1)), [directory, directory]);
  assert.deepEqual(made.launched.flat().filter((argument) => argument.includes(script)), []);
});
