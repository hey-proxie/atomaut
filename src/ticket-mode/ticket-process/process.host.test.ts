/**
 * HEY-261, ON THE HOST: a ticket process started from inside a run's scope answers on its port, with the same pid, after that scope is stopped, which is what a session restart does to a run; and the next caller of the ticket lists it, reads
 * its log, restarts it and stops it. A process at its limit leaves nothing behind, a grandchild with a session of its own included, and a command that fails at once is started 4 times.
 *
 * HEY-473: a stop that was asked for ends inside its unit's stop time under processor pressure, and leaves no failed unit and no error line.
 *
 * Run with ATOMAUT_HOST_TESTS=1 on a Linux host with a user systemd bus. It takes about two minutes, most of it the real waits between the tries and the stops under a share of one core. Its ticket's key and its state directory are its own, so no board sees it.
 */
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { attempt } from "../../lib/attempt.ts";
import { withSessionBus } from "../../lib/processes/session-bus.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { assertServiceManagerAllowed, SERVICE_UNITS_ENV } from "../../plugins/programs/service-manager-under-tests.ts";
import { verbatimArguments } from "../jobserver/leased-command/command-cap.ts";
import { liveDependencies } from "../jobserver/live-dependencies.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { unitArguments } from "./command/starting.ts";
import { KILLED } from "./end-others.ts";
import { liveMachine } from "./machine.ts";
import { specWith, stateWith } from "./process.test.support.ts";
import type { Look, PressedProcess, ProcessOutput, ProcessRun } from "./process.types.ts";
import { processDirectory, processUnit, readState, ticketFilesDirectory, unitKeyOf, writeSpec, writeState } from "./record.ts";

const KEY = `HEYTEST-${process.pid}`;
/** The keys of the stops that run together: one ticket stops one process at a time. */
const PRESSED_KEYS = [1, 2, 3].map((at) => `${KEY}-${at}`);
const RUN_UNIT = runUnitName(KEY);
/** What the names of this file's own units begin with. */
const OWN_UNITS = ["-", "_"].map((after) => `atomaut-ticket-${unitKeyOf(KEY)}${after}`);
askForOwnUnits();
const COMMAND = fileURLToPath(new URL("../../commands/ticket-mode/ticket-process/command-cli.ts", import.meta.url));
const WAIT_MS = 15_000;
const LOOK_MS = 100;

/** A server that answers with its pid, on the port it is given. */
const SERVER = `const { createServer } = require("node:http"); createServer((_, answer) => answer.end(String(process.pid))).listen(Number(process.argv[2]), () => console.log("listening as " + process.pid));`;

/** The files the tests share: the ticket's folder, the host file that names the state directory, and the server. */
function layOut(): void {
  for (const key of [KEY, ...PRESSED_KEYS]) mkdirSync(ticketFilesDirectory(stateDirectory, key), { recursive: true });
  writeFileSync(join(root, "host.json"), JSON.stringify({ stateDir: stateDirectory }));
  writeFileSync(join(root, "server.cjs"), SERVER);
}

restoreSessionBus();

/** Ask the real manager for this file's own units by name (HEY-373). The commands it starts inherit the variable. */
function askForOwnUnits(): void {
  process.env[SERVICE_UNITS_ENV] = OWN_UNITS.join(",");
}

/** Why this test cannot run here, or false. */
function whyNot(): string | false {
  if (process.env.ATOMAUT_HOST_TESTS !== "1") return "it makes real systemd units: set ATOMAUT_HOST_TESTS=1 to run it";
  if (process.platform !== "linux") return "it needs systemd";
  return attempt(() => execFileSync("busctl", ["--user", "status"], { stdio: "ignore" })).ok ? false : "this machine has no user bus that busctl reaches";
}

const skip = whyNot();

/** Give this process the bus a run has switched off (HEY-294): `busctl --user` needs it, and without it these tests skip without a word. */
function restoreSessionBus(): void {
  Object.assign(process.env, withSessionBus(process.env));
}
const root = skip === false ? temporaryDirectoryForFile("ticket-process-host-") : "";
const stateDirectory = join(root, "state");
const ticketDirectory = ticketFilesDirectory(stateDirectory, KEY);
const machine = liveMachine();
if (skip === false) layOut();
/** What has the run's scope pass a command's words as they are, where the host takes the flag. */
const verbatim = skip === false ? await verbatimArguments(liveDependencies().canScope) : [];

/** Values of this file's own for what the `gh` wrapper routes by (HEY-711). */
const GH_ROUTING = { GH_CONFIG_DIR: join(root, "gh"), ATOMAUT_GH_ROLE: "workers", HERDR_WORKSPACE_ID: "w-test", HERDR_SOCKET_PATH: join(root, "herdr.sock") };

const environment = { ...process.env, ...GH_ROUTING, ATOMAUT_TICKET: KEY, ATOMAUT_TICKET_HOST: join(root, "host.json") };

after(async function endWhatThisFileMade() {
  if (skip !== false) return;
  const units = await ownUnits();
  for (const unit of units) await machine.stop(unit);
  attempt(() => execFileSync("systemctl", ["--user", "stop", `${RUN_UNIT}-*.scope`, `${RUN_UNIT}_*.scope`], { stdio: "ignore" }));
});

const ownUnits = async (): Promise<string[]> => {
  const units = await machine.liveUnits();
  return units.filter((unit) => OWN_UNITS.some((prefix) => unit.startsWith(prefix)));
};

/** The name of a scope of the made-up run of the ticket `key`, as the board names one. */
const scopeName = (key: string = KEY): string => `${runUnitName(key)}-${Date.now()}.scope`;

/**
 * `atomaut process` with `args`, from inside a scope of the run of the ticket `key`, as a session of it types it; its exit code and all it said.
 * The scope is given {@link verbatim} (HEY-521): else it can empty a `${x}` before `atomaut` reads it, which a session's shell does not do.
 * @param key the ticket's key
 * @param commandArguments the arguments after the verb
 */
const inRunOf = (key: string, commandArguments: readonly string[]): Promise<ProcessRun> => new Promise((done) => {
  execFile("systemd-run", ["--user", "--scope", "--quiet", ...verbatim, `--unit=${scopeName(key)}`, "--", process.execPath, COMMAND, ...commandArguments], { env: { ...environment, ATOMAUT_TICKET: key }, cwd: root }, (error, stdout, stderr) => {
    done({ code: error === null ? 0 : Number(error.code), said: stdout + stderr });
  });
});

/** {@link inRunOf} the file's own ticket, with `commandArguments`. */
const inRun = (...commandArguments: string[]): Promise<ProcessRun> => inRunOf(KEY, commandArguments);

/** The exit code of `atomaut process` with `commandArguments` from a scope of the run. */
async function codeOf(...commandArguments: string[]): Promise<number> {
  const { code } = await inRun(...commandArguments);
  return code;
}

/** What `atomaut process` with `commandArguments` says from a scope of the run. */
async function saidOf(...commandArguments: string[]): Promise<string> {
  const { said } = await inRun(...commandArguments);
  return said;
}

/** Start `script` in a shell as the process `name`, and answer its output and how it was recorded once it has ended. */
async function outputOf(name: string, script: string): Promise<ProcessOutput> {
  const directory = processDirectory(ticketDirectory, name);
  const { said } = await inRun("start", `--name=${name}`, "--limit=5m", "--", "sh", "-c", script);
  const state = await until("the command ends", () => (["ended", "failed"].includes(readState(directory)?.status ?? "") ? readState(directory) : null));
  return { said, log: readFileSync(join(directory, "output.log"), "utf8"), detail: state.detail, status: state.status };
}

/** Wait until `look` gives something, and answer it. THROWS, naming `what` was waited for, when it does not. */
async function until<T>(what: string, look: Look<T>): Promise<T> {
  const before = Date.now() + WAIT_MS;
  let seen = await look();
  while (seen === null && Date.now() < before) {
    await sleep(LOOK_MS);
    seen = await look();
  }
  if (seen === null) throw new Error(`${what} did not happen in ${WAIT_MS} ms`);
  return seen;
}

/** The answer of the server on `port`, or null when nothing answers. */
const answerOn = async (port: number): Promise<Response | null> => {
  try {
    return await fetch(`http://127.0.0.1:${port}/`);
  } catch {
    return null;
  }
};

/** The pid the server on `port` answers with, or null when it does not answer. */
const pidOn = async (port: number): Promise<number | null> => {
  const answer = await answerOn(port);
  return answer === null ? null : Number(await answer.text());
};

/** A port nothing listens on. */
const freePort = (): Promise<number> => new Promise((done) => {
  const server = createServer().listen(0, () => {
    const { port } = server.address() as AddressInfo;
    server.close(() => done(port));
  });
});

const isAlive = (pid: number): boolean => existsSync(`/proc/${pid}`) && !/^\d+ \(.*\) [ZX]/.test(readFileSync(`/proc/${pid}/stat`, "utf8"));

test("HEY-261: a process outlives the scope of the run that started it, and the next session lists, reads, restarts and stops it", { skip }, async () => {
  const port = await freePort();
  const scope = scopeName();
  const start = `"${process.execPath}" "${COMMAND}" start --name=pages --limit=5m --port=${port} --health=http://127.0.0.1:${port}/ -- "${process.execPath}" server.cjs ${port}`;
  execFile("systemd-run", ["--user", "--scope", "--quiet", `--unit=${scope}`, "--", "sh", "-c", `${start}; sleep 600`], { env: environment, cwd: root }, () => {});
  const before = await until("the server answers", () => pidOn(port));
  execFileSync("systemctl", ["--user", "stop", scope]);
  assert.equal(await pidOn(port), before, "the same process answers after its session's scope has ended");

  const listed = await inRun("list");
  assert.match(listed.said, new RegExp(`^pages: running, port ${port}, 4m left`));
  assert.match(await saidOf("log", "pages"), new RegExp(`listening as ${before}`));
  const restarted = await inRun("restart", "pages");
  assert.equal(restarted.code, 0, restarted.said);
  const next = await until("the restarted server answers", () => pidOn(port));
  assert.notEqual(next, before);
  assert.equal(await codeOf("stop", "pages"), 0);
  assert.deepEqual([await pidOn(port), isAlive(next), await ownUnits()], [null, false, []]);
});

test("HEY-261: a second process on a port in use is refused, naming the one that holds it", { skip }, async () => {
  const port = await freePort();
  assert.equal(await codeOf("start", "--name=first", "--limit=5m", `--port=${port}`, "--", process.execPath, "server.cjs", String(port)), 0);
  const second = await inRun("start", "--name=second", "--limit=5m", `--port=${port}`, "--", process.execPath, "server.cjs", String(port));
  assert.deepEqual([second.code, second.said], [1, `process: port ${port} is in use by ${KEY}'s process first: nothing was started\n`]);
  assert.equal(await codeOf("stop", "first"), 0);
});

/** Start a process named `twice` on `port`, from a scope of the run. */
const startOn = (port: number): Promise<ProcessRun> => inRun("start", "--name=twice", "--limit=5m", `--port=${port}`, "--", process.execPath, "server.cjs", String(port));

test("HEY-261: of two starts of one name at once, one is refused, and the other is the one that is recorded and runs", { skip }, async () => {
  const ports = [await freePort(), await freePort()];
  const starts = await Promise.all(ports.map(startOn));
  assert.deepEqual(starts.map(({ code }) => code).toSorted((a, b) => a - b), [0, 1]);
  const winner = ports[starts.findIndex(({ code }) => code === 0)];
  assert.match(await saidOf("list"), new RegExp(`^twice: running, port ${winner}, `, "m"));
  assert.notEqual(await pidOn(winner), null);
  assert.equal(await codeOf("stop", "twice"), 0);
});

test("HEY-261: at its limit a process ends with everything it started, a grandchild in a session of its own included", { skip }, async () => {
  const directory = processDirectory(ticketDirectory, "short");
  const now = Date.now();
  const spec = specWith({ name: "short", command: ["sh", "-c", "setsid sleep 600 & echo $! ; echo started; wait"], dir: root, ports: [], startedAt: now, deadline: now + 3000 });
  writeSpec(directory, spec);
  writeState(directory, stateWith({ status: "starting", begun: now, at: now }));
  await machine.launch(unitArguments(processUnit(KEY, "short"), { dir: directory, spec }, { now, env: process.env }));
  const grandchild = await until("the command prints its child's pid", () => {
    const printed = attempt(() => /^(\d+)$/m.exec(readFileSync(join(directory, "output.log"), "utf8")));
    return printed.ok && printed.value !== null ? Number(printed.value[1]) : null;
  });
  assert.equal(isAlive(grandchild), true);
  await until("the unit ends", async () => {
    const units = await ownUnits();
    return units.length === 0 ? true : null;
  });
  assert.deepEqual([readState(directory)?.status, isAlive(grandchild)], ["limit", false]);
});

test("HEY-261: a command that fails at once is started 4 times and then left, and the start says why", { skip }, async () => {
  const started = await inRun("start", "--name=loop", "--limit=5m", "--", process.execPath, "-e", String.raw`console.log('try'); require('node:fs').writeSync(1, 'x'.repeat(50000) + '\nlast words\n'); process.exit(3)`);
  assert.equal(started.code, 1);
  assert.match(started.said, /^process: loop is not running \(failed: exit 3\)/);
  assert.equal(started.said.match(/^try$/gm)?.length, 4);
  assert.equal(started.said.match(/^last words$/gm)?.length, 4, "what a command says as it ends is in its log");
  assert.deepEqual(await ownUnits(), []);
});

test("HEY-261: another ticket's name in the variable is refused from this run's scope", { skip }, async () => {
  mkdirSync(ticketFilesDirectory(stateDirectory, "OTHER-1"), { recursive: true });
  const asked = await new Promise<string>((done) => {
    execFile("systemd-run", ["--user", "--scope", "--quiet", `--unit=${scopeName()}`, "--", process.execPath, COMMAND, "list"], { env: { ...environment, ATOMAUT_TICKET: "OTHER-1" } }, (_error, stdout, stderr) => done(stdout + stderr));
  });
  assert.match(asked, /ATOMAUT_TICKET says OTHER-1, but this run is another's \(agent-org-run-HEYTEST_\d+\)/);
});

test("HEY-387: a command gets the runtime directory with the session bus off, and can make a user scope", { skip }, async () => {
  const { log, status, detail } = await outputOf("environment", 'env && systemd-run --user --scope --quiet true && echo "scope made"');
  assert.match(log, new RegExp(`^XDG_RUNTIME_DIR=${process.env.XDG_RUNTIME_DIR}$`, "m"));
  assert.match(log, /^DBUS_SESSION_BUS_ADDRESS=disabled:$/m);
  assert.match(log, /^scope made$/m);
  assert.deepEqual([status, detail], ["ended", "exit 0"]);
});

test("HEY-711: a command gets the gh routing variables of the shell that started it", { skip }, async () => {
  const { log } = await outputOf("routing", "env");
  const given = new Set(log.split("\n"));
  assert.deepEqual(Object.entries(GH_ROUTING).filter(([name, value]) => !given.has(`${name}=${value}`)), []);
});

test("HEY-387: a command that writes to stderr and exits 0 is recorded with that line", { skip }, async () => {
  const { status, detail } = await outputOf("hidden", "echo 'the real command failed' >&2; exit 0");
  assert.deepEqual([status, detail], ["ended", 'exit 0, last line on stderr: "the real command failed"']);
});

/** The share of one core a unit is held to while it is stopped, so that its supervisor runs under processor pressure. */
const QUOTA = "1%";

/** A command that says it is ready and waits to be stopped. */
const QUICK = `console.log("ready " + process.pid); setInterval(() => {}, 1000)`;
/** A command that ignores SIGTERM. */
const DEAF = `process.on("SIGTERM", () => {}); ${QUICK}`;
/** A command that ends on SIGTERM, with a helper in a session of its own that ignores it. */
const HELPED = `const helper = require("node:child_process").spawn(process.execPath, ["-e", 'process.on("SIGTERM", () => {}); process.send("deaf"); setInterval(() => {}, 1000)'], { detached: true, stdio: ["ignore", "ignore", "ignore", "ipc"] }); helper.once("message", () => console.log("ready " + helper.pid)); setInterval(() => {}, 1000)`;
/** A command that writes 110 MB before it says it is ready. */
const WORDY = `const block = ("x".repeat(1023) + String.fromCharCode(10)).repeat(1024); let left = 110; const write = () => { if (left-- === 0) return console.log("ready " + process.pid); process.stdout.write(block, write); }; write(); setInterval(() => {}, 1000)`;

test("HEY-473: a command that ends at once is stopped cleanly under processor pressure", { skip }, async () => {
  const outcome = await pressedStop({ key: KEY, name: "quick", script: QUICK });
  assertClean(outcome);
  assert.equal(outcome.detail, "");
});

test("HEY-473: a command that ignores SIGTERM is killed under processor pressure, and no unit fails", { skip }, () => assertKilledCleanly("deaf", DEAF));

test("HEY-473: a helper that ignores SIGTERM and outlives its command is killed under processor pressure, and no unit fails", { skip }, () => assertKilledCleanly("helped", HELPED));

test("HEY-473: a command that has written 100 MB is stopped cleanly under processor pressure", { skip }, async () => {
  const outcome = await pressedStop({ key: KEY, name: "wordy", script: WORDY });
  assertClean(outcome);
  assert.equal(outcome.detail, "");
});

/** Stop three of `script`, each as the process `name`, at once, since one alone passed before the fix in about one stop of four, and assert each was clean and its record says it was killed. */
async function assertKilledCleanly(name: string, script: string): Promise<void> {
  const outcomes = await Promise.all(PRESSED_KEYS.map((key) => pressedStop({ key, name, script })));
  for (const outcome of outcomes) assertClean(outcome);
  for (const outcome of outcomes) assertSaidKilled(outcome);
}

/** Start the process `script`, as `name` of the ticket `key`, wait until it prints `ready` and a pid, press its unit and stop it, and answer how the stop went. */
async function pressedStop({ key, name, script }: PressedProcess) {
  const directory = processDirectory(ticketFilesDirectory(stateDirectory, key), name);
  const unit = processUnit(key, name);
  const since = Math.floor(Date.now() / 1000);
  const started = await inRunOf(key, ["start", `--name=${name}`, "--limit=5m", "--", process.execPath, "-e", script]);
  assert.equal(started.code, 0, started.said);
  const printed = await until("the command is ready", () => {
    const log = attempt(() => readFileSync(join(directory, "output.log"), "utf8"));
    return log.ok ? /^ready (\d+)$/m.exec(log.value) : null;
  });
  press(unit);
  const stopped = await inRunOf(key, ["stop", name]);
  const units = await ownUnits();
  return { stopped, pid: Number(printed[1]), detail: readState(directory)?.detail, journal: journalOf(unit, since), isLeft: units.includes(unit) };
}

/** Hold `unit` to {@link QUOTA} until it ends. */
function press(unit: string): void {
  const commandArguments = ["--user", "set-property", "--runtime", unit, `CPUQuota=${QUOTA}`];
  assertServiceManagerAllowed("systemctl", commandArguments);
  execFileSync("systemctl", commandArguments);
}

/** What the manager logged of `unit` since `since`, in seconds of the clock. */
const journalOf = (unit: string, since: number): string => execFileSync("journalctl", ["--user", `--unit=${unit}`, `--since=@${since}`, "--no-pager"], { encoding: "utf8" });

/**
 * Assert that the stop of `outcome` was clean: it exited 0, left no unit, and the manager logged no error of it.
 * @param outcome how the stop went
 */
function assertClean(outcome: Awaited<ReturnType<typeof pressedStop>>): void {
  assert.equal(outcome.stopped.code, 0, outcome.stopped.said);
  assert.match(outcome.journal, /Stopp(ing|ed)/, "the journal of the unit was read");
  assert.doesNotMatch(outcome.journal, /timed out|Failed with result/);
  assert.equal(outcome.isLeft, false);
}

/**
 * Assert that the record and the line `stop` printed of `outcome` say the process was killed, and that it is gone.
 * @param outcome how the stop went
 */
function assertSaidKilled(outcome: Awaited<ReturnType<typeof pressedStop>>): void {
  assert.equal(outcome.detail, KILLED);
  assert.ok(outcome.stopped.said.includes(`(${KILLED})`), outcome.stopped.said);
  assert.equal(isAlive(outcome.pid), false);
}

test("HEY-521: a command that holds ${x} is run with its words as given, and logs the variable's value", { skip }, async () => {
  const outcome = await outputOf("braced", 'x=held; echo "value=[${x}]"');
  assert.equal(outcome.status, "ended", outcome.said + outcome.log);
  assert.match(outcome.log, /^value=\[held\]$/m);
});
