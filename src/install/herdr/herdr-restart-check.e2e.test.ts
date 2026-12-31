/** HEY-32: `atomaut herdr:restart-check <dir>` restarts a scratch herdr under two stand-in runs, resumes them with the board's own pass, and writes what it saw into `<dir>`. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { ExecOptions, ExecResult } from "../../plugins/manifest.ts";
import { RESUME_PROMPT } from "../../ticket-mode/pool-resume/resume-prompt.ts";
import { main } from "./herdr-restart-check.ts";
import type { AsyncWork, Call, CheckOptions, Faults, MaybeAsyncWork, Pane, PaneCall, ProgramCall, State, StderrCollection, TemporaryRun } from "./herdr-restart-check.types.ts";
import { STAND_IN, temporaryRoot } from "./herdr-restart-scratch.ts";
import type { RestartCheckSeams } from "./herdr-restart-scratch.types.ts";

const SERVES = "https://host.ts.net:9443 (tailnet only)\n|-- / proxy http://127.0.0.1:7777\n\nhttps://host.ts.net:9444 (tailnet only)\n|-- / proxy http://127.0.0.1:7778";
const EVIDENCE = ["cards.txt", "log.txt", "runs.json", "serve-status.txt", "summary.txt"];

const answered = (stdout = ""): ExecResult => ({ status: 0, stdout, stderr: "" });
const failed = (stderr: string): ExecResult => ({ status: 1, stdout: "", stderr });
const json = (result: unknown): ExecResult => answered(JSON.stringify({ result }));

/** A command that must not be run: a test that reaches it fails. */
const refuseAnyRun = async (): Promise<ExecResult> => assert.fail("nothing is run");

/** The `KEY=value` words of `words`, as an environment. */
const environmentOf = (words: readonly string[]): Record<string, string> => Object.fromEntries(words.filter((word) => /^[A-Z_]+=/.test(word)).map((word) => [word.slice(0, word.indexOf("=")), word.slice(word.indexOf("=") + 1)]));

/** A command run on the machine of `faults`, writing into a directory that does not exist yet, with a herdr on its PATH and the host's `HERDR_*` variables set. `replaced` takes the place of seams. `left` is what its temporary directory's parent still holds. */
async function check({ faults = {}, replaced = {} }: CheckOptions = {}) {
  const work = temporaryDirectory("herdr-restart-check-test-");
  const bin = herdrOnPath(work);
  const made = machine(faults);
  const out = join(work, "out");
  const seams = { exec: made.exec, readEnviron: made.readEnviron, wait: async () => {}, exposure: servingOn(9443, 9444), env: { PATH: bin, HERDR_SOCKET_PATH: "/host/herdr.sock", HERDR_SESSION: "tickets" }, ...replaced };
  const { result, left, temporary } = await inOwnTemporary(() => main([out], seams));
  const read = (file: string) => readFileSync(join(out, file), "utf8");
  return { ...made, result, out, temporary, left, read };
}

/** The seam for a host whose exposure serves the page on `ui` and the terminals on `terminal`. */
const servingOn = (ui: number, terminal: number): NonNullable<RestartCheckSeams["exposure"]> => async () => ({ ports: () => ({ ui, terminal }) });

/** A folder under `work` to put on PATH, holding a `herdr` for the command to find. */
function herdrOnPath(work: string): string {
  const bin = join(work, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "herdr"), "#!/bin/sh\nexit 1\n");
  chmodSync(join(bin, "herdr"), 0o755);
  return bin;
}

/**
 * The machine the command runs on, in the small. herdr keeps panes as herdr 0.9.3 did when measured (2026-12-16): it takes a resume command only for a pane whose agent it has seen, which it has not at the first ask, and
 * a restart brings back only a pane that reported one, started from that command and without the `--env` of its `workspace create`. It lists each stand-in as `unknown`, as it did live. Each start runs the real stand-in
 * script, to the end of an empty input.
 * `faults` says what goes wrong.
 */
function machine(faults: Faults = {}) {
  const calls: Call[] = [];
  const state: State = { panes: new Map(), unitStarted: 100, detected: false, standIn: "", faults };
  const programs = programsOf(state);
  const exec = async (file: string, arguments_: readonly string[], options: ExecOptions): Promise<ExecResult> => {
    const program = basename(file);
    calls.push({ program, args: arguments_, options });
    return programs[program](arguments_);
  };
  const readEnviron = (pid: number) => Object.entries(present(state.panes.get(`w${pid}:p1`), "the fake pane of the child process").environment).map(([name, value]) => `${name}=${value}`).join("\0");
  return { calls, exec, readEnviron, of: (program: string) => calls.filter((call) => call.program === program) };
}

/** The four programs the command runs, over the machine's `state`. */
const programsOf = (state: State): Record<string, ProgramCall> => ({
  herdr: (arguments_) => herdr(state, arguments_),
  "systemd-run": (arguments_) => systemdRun(state, arguments_),
  systemctl: (arguments_) => systemctl(state, arguments_),
  tailscale: () => (state.faults.noTailscale === true ? { status: null, stdout: "", stderr: "spawn tailscale ENOENT" } : answered(`${SERVES}\n`)),
});

/** `systemd-run`: it refuses, or notes on `state` where the stand-in program is, from the `arguments_` that set the unit's `TMPDIR`. */
function systemdRun(state: State, arguments_: readonly string[]): ExecResult {
  if (state.faults.refusedUnit !== undefined) return failed(`${state.faults.refusedUnit}\n`);
  const variable = "--setenv=TMPDIR=";
  const setenvArgument = present(arguments_.find((argument) => argument.startsWith(variable)), "the setenv argument that sets TMPDIR");
  Object.assign(state, { standIn: join(setenvArgument.slice(variable.length), "bin", "claude") });
  return answered();
}

/** `systemctl --user <verb> <unit>` from `args`, over the machine's `state`, where `verb` is what it is asked to do. */
function systemctl(state: State, [, verb]: readonly string[]): ExecResult {
  if (verb === "show") return answered(`${state.unitStarted}\n`);
  if (verb === "restart") bringBack(state);
  return verb === "stop" && state.faults.stopRefused !== undefined ? failed(state.faults.stopRefused) : answered();
}

/** The restart of the unit on `state`: each pane comes back empty, and one that reported a resume command is started from it. */
function bringBack(state: State): void {
  Object.assign(state, { unitStarted: state.unitStarted + 100 });
  for (const pane of state.panes.values()) restore(state, pane);
}

/** `pane` as the restart leaves it: empty, then started again when `state` restores and the pane reported a command. */
function restore(state: State, pane: Pane): void {
  Object.assign(pane, { environment: {}, screen: "", agent: false });
  if (pane.resume !== null && state.faults.restoresNothing !== true) start(state, pane, environmentOf(pane.resume));
}

/** What the stand-in printed at its first start in a folder, at its second, and so on. The number is all its answer depends on, so each is asked of the real script once. */
const SCREENS = new Map<number, string>();

/** Starts the stand-in of `state` in `pane` with `environment`, to the end of an empty input. */
function start(state: State, pane: Pane, environment: Record<string, string>): void {
  Object.assign(pane, { environment, screen: screenOfNextStart(state.standIn, pane.folder), agent: true });
}

/** What `script` prints at its next start in `folder`, where it leaves the line in `starts.txt` that numbers the one after. */
function screenOfNextStart(script: string, folder: string): string {
  const starts = join(folder, "starts.txt");
  const number = existsSync(starts) ? readFileSync(starts, "utf8").split("\n").length : 1;
  const known = SCREENS.get(number);
  if (known === undefined) return remembered(number, spawnSync("sh", [script], { cwd: folder, input: "", encoding: "utf8" }).stdout);
  appendFileSync(starts, "start\n");
  return known;
}

/** `screen`, kept as what start `number` prints. */
function remembered(number: number, screen: string): string {
  SCREENS.set(number, screen);
  return screen;
}

/** One herdr call, `--session <name> <noun> <verb> …` in `arguments_`, over the machine's `state`. */
function herdr(state: State, arguments_: readonly string[]): ExecResult {
  const [noun, verb, target] = arguments_.slice(2);
  if (noun === "workspace" && verb === "list") return json({ workspaces: state.panes.values().map((pane) => ({ label: pane.label, workspace_id: pane.workspace, agent_status: "unknown" })).toArray() });
  if (noun === "agent" && verb === "list") return json({ agents: state.panes.values().filter((pane) => pane.agent).map((pane) => ({ workspace_id: pane.workspace, pane_id: `${pane.workspace}:p1`, agent_status: "unknown" })).toArray() });
  if (noun === "workspace" && verb === "create") return state.faults.garbled === true ? answered("not a listing") : createWorkspace(state, arguments_);
  const pane = state.panes.get(verb === "process-info" ? flagOf(arguments_, "--pane") : target);
  return pane === undefined ? failed(`agent target ${target} not found`) : paneCalls[verb](state, pane, arguments_);
}

/** The value after the flag `name` in `arguments_`. */
const flagOf = (arguments_: readonly string[], name: string): string => arguments_[arguments_.indexOf(name) + 1];

/** `workspace create`: a new pane on `state`, with the label, folder and variables `arguments_` give. */
function createWorkspace(state: State, arguments_: readonly string[]): ExecResult {
  const workspace = `w${state.panes.size + 1}`;
  const environment = environmentOf(arguments_.filter((_, at) => arguments_[at - 1] === "--env"));
  state.panes.set(`${workspace}:p1`, { label: flagOf(arguments_, "--label"), workspace, folder: flagOf(arguments_, "--cwd"), environment, screen: "", agent: false, resume: null });
  return json({ root_pane: { pane_id: `${workspace}:p1` }, workspace: { workspace_id: workspace } });
}

/** The calls on one pane, by verb. */
const paneCalls: Record<string, PaneCall> = {
  run: (state, pane, arguments_) => {
    start(state, pane, { ...pane.environment, ...environmentOf(arguments_[5].split(" ").map((word) => word.replaceAll("'", ""))) });
    return answered();
  },
  "report-agent-session": (state, pane, arguments_) => reportSession(state, pane, arguments_),
  read: (state, pane) => (state.faults.unreadable === true ? failed("server_not_running") : answered(pane.screen)),
  "process-info": (_state, pane) => json({ process_info: { foreground_processes: pane.agent ? [{ name: "claude", pid: Number(pane.workspace.slice(1)) }] : [] } }),
  prompt: (state, pane, arguments_) => prompt(state, pane, arguments_[5]),
};

/** `pane report-agent-session`: refused at the first ask on `state`, then `pane` keeps the resume command after `--` in `arguments_`. */
function reportSession(state: State, pane: Pane, arguments_: readonly string[]): ExecResult {
  const seen = state.detected;
  Object.assign(state, { detected: true });
  if (!seen) return failed("resume_argv requires the reporter to hold the pane");
  Object.assign(pane, { resume: arguments_.slice(arguments_.indexOf("--") + 1) });
  return answered();
}

/** `agent prompt`: the stand-in of `pane` keeps `text`, unless `state` says herdr refuses it. */
function prompt(state: State, pane: Pane, text: string): ExecResult {
  if (state.faults.refusesPrompts === true) return failed("agent_blocked");
  appendFileSync(join(pane.folder, "prompts.txt"), `${text}\n`);
  return answered();
}

/** Runs `work` with `TMPDIR` at a folder of its own, short enough for a socket's path, which is removed afterwards. `left` is what `work` left in it. */
async function inOwnTemporary<T>(work: AsyncWork<T>): Promise<TemporaryRun<T>> {
  const temporary = mkdtempSync("/tmp/hrct-");
  try {
    const result = await withTmpdir(temporary, work);
    return { result, left: readdirSync(temporary), temporary };
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

/** Runs `work` with `TMPDIR` at `directory`, and puts it back. */
async function withTmpdir<T>(directory: string, work: MaybeAsyncWork<T>): Promise<T> {
  const before = process.env.TMPDIR;
  try {
    process.env.TMPDIR = directory;
    return await work();
  } finally {
    restoreTmpdir(before);
  }
}

/** Puts `TMPDIR` back to what it was `before`, unset included. */
function restoreTmpdir(before: string | undefined): void {
  if (before === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = before;
}

const lines = (text: string) => text.split("\n").filter((line) => line !== "");

/** Runs `work` with what it writes to standard error collected. */
async function withStderrCollected<T>(work: AsyncWork<T>): Promise<StderrCollection<T>> {
  const written: string[] = [];
  const write = process.stderr.write;
  try {
    process.stderr.write = ((chunk: string | Uint8Array) => { written.push(String(chunk)); return true; }) as typeof process.stderr.write;
    return { result: await work(), written };
  } finally {
    process.stderr.write = write;
  }
}

test("HEY-32: the command restarts a scratch herdr under two stand-in runs and they are resumed", async () => {
  const run = await check();
  assert.equal(run.result.code, 0, run.result.err);
  const runs = JSON.parse(run.read("runs.json"));
  for (const key of ["HRC-1", "HRC-2"]) {
    assert.deepEqual(runs[key].before.prompts, [], `${key} is sent nothing before the restart`);
    assert.deepEqual(runs[key].after.prompts, [RESUME_PROMPT], `${key} is sent the resume prompt once`);
  }
  const cards = lines(run.read("cards.txt"));
  assert.equal(cards.length, 2);
  for (const [at, card] of cards.entries()) assert.match(card, new RegExp(String.raw`^HRC-${at + 1}: Resumed after a restart at \d\d:\d\d$`));
  for (const key of ["HRC-1", "HRC-2"]) assert.equal(lines(run.read("log.txt")).filter((line) => line.includes(`${key} was sent the resume prompt after a restart`)).length, 1, `${key}: one log line`);
  assert.match(run.read("summary.txt"), /^restart read: herdr \(herdr's start on record: 100 before, 200 after\)$/m);
  assert.match(run.read("summary.txt"), /^resume result: passed$/m);
});

test("HEY-32: the restart uses the board's own resume pass, and the command holds no second copy of its rules", () => {
  const [observation, ...rest] = ["./herdr-restart-check/observation.ts", "./herdr-restart-check.ts", "./herdr-restart-check/stand-ins.ts", "./herdr-restart-check/evidence.ts", "./herdr-restart-check/serve-report.ts", "./herdr-restart-scratch.ts"].map((file) => readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8"));
  assert.match(observation, /import \{[^}]*\breadRestart\b[^}]*\} from "\.\.\/\.\.\/\.\.\/ticket-mode\/pool-resume\/restart-reading\.ts";/);
  assert.match(observation, /import \{[^}]*\bresumeAfterRestart\b[^}]*\} from "\.\.\/\.\.\/\.\.\/ticket-mode\/pool-resume\/pool-resume\.ts";/);
  for (const source of [observation, ...rest]) assertNoCopiedRule(source);
});

/** Fails when `source` holds the prompt's words, reads what an interrupted pane shows, or names the restart record's file. */
function assertNoCopiedRule(source: string): void {
  assert.equal(source.includes(RESUME_PROMPT.slice(0, 40)), false, "the prompt's words");
  assert.doesNotMatch(source, /INTERRUPTED|includes\(["'`]Interrupted/, "what an interrupted pane shows is the pass's to read");
  assert.equal(source.includes("restarts.json"), false, "the record's name");
}

test("HEY-32: the caller is outside the scratch unit: nothing is asked of the host's herdr or its unit", async () => {
  const run = await check();
  const [started] = run.of("systemd-run");
  const unit = present(started.args.find((argument) => argument.startsWith("--unit=")), "the unit argument of the started run").slice("--unit=".length);
  assert.match(unit, /^atomaut-herdr-check-\d+-[0-9a-f]{6}$/);
  assert.ok(started.args.includes("--property=KillMode=control-group"));
  assert.match(present(started.args.find((argument) => argument.startsWith("--property=UnsetEnvironment=")), "the UnsetEnvironment property of the run"), /[= ]HERDR_SOCKET_PATH( |$)/, "a socket path the user manager holds does not reach the scratch server");
  assert.deepEqual(run.of("systemctl").map((call) => call.args[1]).filter((verb) => verb !== "show"), ["restart", "stop"]);
  for (const { args } of run.of("systemctl")) assert.equal(args[2], unit, args.join(" "));
  assert.ok(run.of("herdr").length > 0);
  for (const call of run.of("herdr")) assertScratchOnly(call);
  assert.ok(run.calls.every(({ args }) => !(args.includes("tickets") || args.includes("atomaut-herdr.service"))));
});

/** Fails when a herdr `call` does not name a scratch session, or lets the host's `HERDR_*` variables through. */
function assertScratchOnly(call: Call): void {
  const { args, options } = call;
  assert.deepEqual([args[0], /^restart-check-[0-9a-f]{4}$/.test(args[1])], ["--session", true], args.join(" "));
  assert.deepEqual(options.withoutEnv, ["HERDR_SOCKET_PATH", "HERDR_SESSION"], `the host's socket does not reach ${args.join(" ")}`);
}

test("HEY-32: the terminals half is read, not changed", async () => {
  const run = await check();
  assert.deepEqual(run.of("tailscale").map((call) => call.args), [["serve", "status"]]);
  assert.equal(run.read("serve-status.txt"), `${SERVES}\n`);
  assert.match(run.read("summary.txt"), /^serve status lists :9443: yes; :9444: yes$/m);
});

test("HEY-32: a machine with no tailscale says so in the report, and the resume result stands", async () => {
  const run = await check({ faults: { noTailscale: true } });
  assert.equal(run.result.code, 0, run.result.err);
  assert.equal(run.read("serve-status.txt"), "tailscale could not be run: spawn tailscale ENOENT\n");
  assert.match(run.read("summary.txt"), /^serve status lists :9443: no; :9444: no$/m);
});

test("HEY-243: a loopback-only host runs no tailscale and says no serve is expected, and the resume result stands", async () => {
  const run = await check({ replaced: { exposure: async () => ({ ports: () => null }) } });
  const said = "no serve is expected: this host's exposure serves on loopback only";
  assert.equal(run.result.code, 0, run.result.err);
  assert.deepEqual(run.of("tailscale"), []);
  assert.equal(run.read("serve-status.txt"), `${said}\n`);
  assert.match(run.read("summary.txt"), new RegExp(`^${said}$`, "m"));
  assert.doesNotMatch(run.read("serve-status.txt") + run.read("summary.txt"), /:9443|:9444/);
  assert.match(run.read("summary.txt"), /^resume result: passed$/m);
});

test("HEY-243: a serving host with other ports is reported on those ports", async () => {
  const run = await check({ replaced: { exposure: servingOn(8443, 8444) } });
  assert.deepEqual(run.of("tailscale").map((call) => call.args), [["serve", "status"]]);
  assert.match(run.read("summary.txt"), /^serve status lists :8443: no; :8444: no$/m);
  const other = await check({ replaced: { exposure: servingOn(9443, 8444) } });
  assert.match(other.read("summary.txt"), /^serve status lists :9443: yes; :8444: no$/m);
});

test("HEY-243: an exposure that cannot be read is reported with its reason, and the resume result stands", async () => {
  const run = await check({ replaced: { exposure: async () => { throw new Error("host.json is not valid JSON"); } } });
  const said = "the host's exposure could not be read: host.json is not valid JSON";
  assert.equal(run.result.code, 0, run.result.err);
  assert.deepEqual(run.of("tailscale"), []);
  assert.equal(run.read("serve-status.txt"), `${said}\n`);
  assert.match(run.read("summary.txt"), new RegExp(`^${said}$`, "m"));
  assert.match(run.read("summary.txt"), /^resume result: passed$/m);
});

test("HEY-32: the command writes its evidence where it is told and leaves nothing behind", async () => {
  const run = await check();
  assert.deepEqual(readdirSync(run.out).toSorted(compareCodeUnits), EVIDENCE);
  assert.equal(run.result.out.split("\n").at(-1), run.out);
  const runs = JSON.parse(run.read("runs.json"));
  for (const key of ["HRC-1", "HRC-2"]) {
    for (const when of ["before", "after"]) assert.ok(runs[key][when].agent !== null && runs[key][when].screen !== null && runs[key][when].entry.phase === "running", `${key} ${when}`);
  }
  assert.equal(present(run.of("systemctl").at(-1), "the last systemctl call of the run").args[1], "stop", "the scratch unit is stopped, and its session's folder goes with the temporary directory");
  const environment = run.of("systemd-run")[0].args.filter((argument) => argument.startsWith("--setenv=")).map((argument) => argument.slice("--setenv=".length));
  for (const name of ["HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME", "TMPDIR"]) {
    assert.ok(environment.some((pair) => pair.startsWith(`${name}=${run.temporary}/aohrc-`)), `${name} is under the temporary directory`);
  }
  assert.deepEqual(run.left, [], "the temporary directory is removed");
});

test("HEY-32: a scratch session that cannot start fails the command", async () => {
  const run = await check({ faults: { refusedUnit: "systemd-run: no user manager" } });
  assert.equal(run.result.code, 1);
  assert.equal(run.result.err, "scratch herdr was not started: systemd-run: no user manager");
  assert.equal(run.result.out, "no run was resumed");
  assert.deepEqual(readdirSync(run.out), []);
  assert.deepEqual(run.of("herdr"), []);
  assert.deepEqual(run.of("systemctl").map((call) => call.args[1]), ["stop"], "systemd may have taken the unit before systemd-run gave up");
  assert.deepEqual(run.left, []);
});

test("HEY-32: herdr's refusals while the check waits are not printed, one each look", async () => {
  const { result: run, written } = await withStderrCollected(() => check({ faults: { unreadable: true } }));
  assert.equal(run.result.err, "herdr:restart-check: the stand-in for HRC-1 did not start");
  assert.deepEqual(written, []);
});

test("HEY-32: a pane herdr does not restore fails the command and is not made again", async () => {
  const run = await check({ faults: { restoresNothing: true } });
  assert.equal(run.result.code, 1);
  assert.equal(run.result.err, "herdr:restart-check: herdr restored no pane for HRC-1 after the restart");
  assert.equal(run.read("summary.txt"), "resume result: failed: herdr restored no pane for HRC-1 after the restart\n");
  assert.equal(run.of("herdr").filter((call) => call.args[2] === "workspace" && call.args[3] === "create").length, 2);
  assert.equal(present(run.of("systemctl").at(-1), "the last systemctl call of the run").args[1], "stop");
});

test("HEY-32: a run the pass could not prompt fails the command, with the evidence written", async () => {
  const run = await check({ faults: { refusesPrompts: true } });
  assert.equal(run.result.code, 1);
  assert.match(present(run.result.err, "the error output of the run"), /HRC-1 lacks the resume prompt sent once, HRC-1 lacks the card line, HRC-1 lacks one log line/);
  assert.match(run.read("summary.txt"), /^HRC-2: the resume prompt sent once: no; the card line: no; one log line: no$/m);
  assert.match(run.read("cards.txt"), /^HRC-1: could not be prompted: agent_blocked$/m);
  assert.deepEqual(readdirSync(run.out).toSorted(compareCodeUnits), EVIDENCE);
});

test("HEY-32: a scratch unit that will not stop fails the command and is named", async () => {
  const run = await check({ faults: { stopRefused: "Failed to stop: access denied" } });
  assert.equal(run.result.code, 1);
  assert.match(present(run.result.err, "the error output of the run"), /^herdr:restart-check: the scratch unit atomaut-herdr-check-\S+ was not stopped: Failed to stop: access denied$/);
});

test("HEY-32: a unit that will not stop is named when the check broke as well", async () => {
  const run = await check({ faults: { garbled: true, stopRefused: "Failed to stop: access denied" } });
  assert.equal(run.result.code, 1);
  assert.match(present(run.result.err, "the error output of the run"), /^herdr:restart-check: .*not a listing.*\nherdr:restart-check: the scratch unit \S+ was not stopped: Failed to stop: access denied$/);
  assert.deepEqual(run.left, []);
});

test("HEY-32: a unit systemd no longer holds is not reported as left running", async () => {
  const run = await check({ faults: { stopRefused: "Failed to stop x.service: Unit x.service not loaded." } });
  assert.equal(run.result.code, 0, run.result.err);
  assert.equal(run.result.err, undefined);
});

test("HEY-32: a command asked to end while it works stops its unit and removes its temporary directory", async () => {
  const interrupt = new AbortController();
  const run = await check({ replaced: { stopped: interrupt.signal, wait: async () => interrupt.abort() } });
  assert.ok(run.of("herdr").length > 0, "it was at work when it was asked");
  assert.ok(run.of("herdr").every((call) => !call.args.includes("prompt")), "nothing is prompted afterwards");
  assert.equal(run.result.code, 1);
  assert.equal(run.result.err, "herdr:restart-check: stopped by a signal");
  assert.equal(present(run.of("systemctl").at(-1), "the last systemctl call of the run").args[1], "stop");
  assert.deepEqual(run.left, []);
});

test("HEY-32: an empty directory that cannot be written is refused before anything is started", async () => {
  const readOnly = join(temporaryDirectory("herdr-restart-check-test-"), "out");
  mkdirSync(readOnly, { mode: 0o500 });
  const result = await main([readOnly], { exec: refuseAnyRun });
  assert.equal(result.code, 2);
  assert.match(present(result.err, "the error output of the refused command"), /^herdr:restart-check: cannot write into /);
});

test("HEY-32: no directory, two, a flag, a file and a directory with something in it are refused before anything is started", async () => {
  const work = temporaryDirectory("herdr-restart-check-test-");
  const file = join(work, "file");
  writeFileSync(file, "");
  for (const argv of [[], ["a", "b"], ["--force"], [""], [file], [work]]) {
    const outcome = await main(argv, { exec: refuseAnyRun });
    assert.equal(outcome.code, 2, argv.join(" "));
  }
});

test("HEY-32: the temporary directory is /tmp where the run's own is too long for herdr's socket", async () => {
  assert.equal(await withTmpdir("/tmp/short", () => temporaryRoot("restart-check-abcd")), "/tmp/short");
  assert.equal(await withTmpdir(`/tmp/${"long".repeat(20)}`, () => temporaryRoot("restart-check-abcd")), "/tmp");
});

test("HEY-32: the stand-in shows an interrupted session, numbers each start, and keeps each line it is sent", () => {
  const folder = temporaryDirectory("herdr-restart-stand-in-");
  const script = join(folder, "claude");
  writeFileSync(script, STAND_IN);
  const start = (input: string) => spawnSync("sh", [script], { cwd: folder, input, encoding: "utf8" }).stdout;
  assert.equal(start("one\ntwo \\n three\n"), "stand-in start 1\n⎿  Interrupted · What should Claude do instead?\n\n> ");
  assert.match(start(""), /^stand-in start 2\n/);
  assert.equal(readFileSync(join(folder, "prompts.txt"), "utf8"), "one\ntwo \\n three\n");
  assert.equal(existsSync(join(folder, "outcome.json")), false);
});
