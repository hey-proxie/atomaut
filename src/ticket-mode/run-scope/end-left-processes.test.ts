/**
 * HEY-246: the board ends the processes a finished run left in its worktree, found by their working directory. Each case is the processes of a made-up host, the open panes and the queue; what is ended is what the fake signal was sent.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { PoolContext } from "../pool/pool-context.types.ts";
import { logged } from "../pool-tracker/pool-blocker-cleared.test.support.ts";
import { endLeftProcesses, KILL_AFTER_MS, strays } from "./end-left-processes.ts";
import type { LaterRun, ProcessBoardSetup, ProcessSeams, ProcInfo } from "./end-left-processes.types.ts";
import type { OpenPanes } from "./end-left-scopes.types.ts";
import { openPanes } from "./end-left-scopes/open-panes.ts";
import type { ScopeSeams } from "./scope.types.ts";
import { fakeHost } from "./scope-fixture.ts";

const ROOT = "/w";
const OWN_PID = 100;
const FIRST_RUN = "agent-org-run-HEY_1-1797800000000.scope";
const SECOND_RUN_OLD = "agent-org-run-HEY_2-1797700000000.scope";
const SECOND_RUN = "agent-org-run-HEY_2-1797800000000.scope";
const CMD_2 = "agent-org-run-HEY_2-cmd-1797800500000123.scope";
const OTHER = "app-something.scope";
const HERDR = "atomaut-herdr.service";

/** The process `pid` of the board user's in `cwd`, with what a test changes in `over`: an orphan with no terminal in a scope of the first run, which started long ago. */
const proc = (pid: number, cwd: string | null, over: Partial<ProcInfo> = {}): ProcInfo =>
  ({ pid, ppid: 1, started: pid * 10, startedMs: 1000, cwd, tty: false, orphan: true, group: FIRST_RUN, ...over });

const none: OpenPanes = { scopes: new Set(), unscopedUnits: new Set() };
const world = (over: Partial<Parameters<typeof strays>[1]> = {}) => ({ root: ROOT, live: new Set<string>(), panes: none, ownPid: OWN_PID, ...over });
const pidsOf = (found: ReturnType<typeof strays>): number[] => found.map(({ proc: { pid } }) => pid);
/** herdr with one pane, whose shell is process 4000, asked with `commandArguments`. */
const herdrCall = async (commandArguments: readonly string[]): Promise<string> =>
  JSON.stringify({ result: commandArguments.includes("list") ? { panes: [{ pane_id: "p:1" }] } : { process_info: { shell_pid: 4000 } } });
/** The pids of the strays of `procs` in `over`'s world. PURE. */
const strayPids = (procs: ProcInfo[], over: Partial<Parameters<typeof strays>[1]> = {}): number[] => pidsOf(strays(procs, world(over)));

test("HEY-246: a finished run's process with its directory deleted is a stray whatever its cgroup, and even for a run this board has no folder for", () => {
  const found = strays([proc(1, `${ROOT}/HEY-1/atomaut (deleted)`, { group: OTHER, orphan: false, tty: true }), proc(2, `${ROOT}/HEY-77/x/y (deleted)`, { group: "" })], world());
  assert.deepEqual(found.map(({ proc: { pid }, run, deleted }) => [pid, run, deleted]), [[1, "HEY-1", true], [2, "HEY-77", true]]);
});

test("HEY-246: a finished run's process in a directory that is still there is a stray only when it is an orphan with no terminal in a run scope or herdr's unit", () => {
  const directory = `${ROOT}/HEY-1/atomaut`;
  const procs = [
    proc(1, directory), proc(2, directory, { group: HERDR }), proc(3, directory, { tty: true }), proc(4, directory, { orphan: false }), proc(5, directory, { group: OTHER }), proc(6, directory, { group: "" }),
  ];
  assert.deepEqual(strayPids(procs), [1, 2]);
});

test("HEY-246: a live or parked run's process is a stray only when its directory is deleted, it is in no scope of the run and it began before the run's current scope", () => {
  const panes: OpenPanes = { scopes: new Set([SECOND_RUN]), unscopedUnits: new Set() };
  const live = new Set(["agent-org-run-HEY_2"]);
  const deleted = `${ROOT}/HEY-2/atomaut (deleted)`;
  const early = { startedMs: 1_797_700_000_000 };
  const procs = [
    proc(1, deleted, { ...early, group: SECOND_RUN_OLD }),
    proc(2, deleted, { ...early, group: OTHER }),
    proc(3, deleted, { ...early, group: CMD_2 }),
    proc(4, deleted, { startedMs: 1_797_800_000_001, group: OTHER }),
    proc(5, `${ROOT}/HEY-2/atomaut`, { ...early, group: OTHER }),
  ];
  assert.deepEqual(strayPids(procs, { live, panes }), [2], "the run's other scopes are its own, and a newer or intact process is its worker's");
  assert.deepEqual(strayPids(procs, { live, panes: none }), [], "with no current scope known nothing is told apart");
});

test("HEY-246: the writer and publish folders, a directory outside the worktree root, and a process with no readable directory are left alone", () => {
  const procs = [proc(1, `${ROOT}/writer/x (deleted)`), proc(2, `${ROOT}/publish (deleted)`), proc(3, "/elsewhere/HEY-1 (deleted)"), proc(4, null), proc(5, `${ROOT}-other/HEY-1 (deleted)`)];
  assert.deepEqual(strays(procs, world()), []);
});

test("HEY-246: the instance, its ancestors and any process in a scope that holds an open pane's shell are never ended", () => {
  const deleted = `${ROOT}/HEY-1/x (deleted)`;
  const panes: OpenPanes = { scopes: new Set([FIRST_RUN]), unscopedUnits: new Set() };
  const procs = [proc(OWN_PID, deleted, { ppid: 50 }), proc(50, deleted, { ppid: 40 }), proc(40, deleted, { ppid: 1 }), proc(7, deleted, { group: FIRST_RUN }), proc(8, deleted, { group: OTHER })];
  assert.deepEqual(strayPids(procs, { panes }), [8]);
});

/** A board over a made-up host, as `setup` describes it: its processes (which the test changes), whether the pane list fails, the runs its queue holds as live, and what was signalled and scheduled. */
function board(setup: ProcessBoardSetup) {
  const { procs, live = [], listFails = false } = setup;
  const signals: string[] = [];
  const later: LaterRun[] = [];
  const seams: ProcessSeams = {
    list: async () => procs,
    signal: (pid, signal) => void signals.push(`${signal} ${pid}`),
    startOf: async (pid) => procs.find((each) => each.pid === pid)?.started ?? null,
    later: (ms, run) => { assert.equal(ms, KILL_AFTER_MS); later.push(run); },
    ownPid: OWN_PID,
  };
  const host = fakeHost({});
  const scopes: ScopeSeams = { ...host.seams, scopes: async () => [] };
  const herdrCall = async (): Promise<string> => {
    if (listFails) throw new Error("herdr is not answering");
    return JSON.stringify({ result: { panes: [] } });
  };
  const store = { get: () => ({ entries: live.map((key) => ({ ticket: { key }, phase: "running" })) }) };
  const context = { deps: { runScopes: scopes, strayProcesses: seams }, settings: { stateDir: "/nonexistent-state", worktreeRoot: ROOT, herdrSession: "s" }, herdrCall, store } as unknown as PoolContext;
  return { ctx: context, signals, later, procs };
}

test("HEY-246: a stray must be seen on two passes in a row, and is then ended with SIGTERM and one line for the run", async () => {
  const strayed = Array.from({ length: 16 }, (_, at) => proc(200 + at, `${ROOT}/HEY-1/atomaut (deleted)`));
  const made = board({ procs: [...strayed, proc(300, `${ROOT}/HEY-2/atomaut`, { group: OTHER })] });
  const first = await logged(() => endLeftProcesses(made.ctx));
  assert.deepEqual([made.signals, first], [[], []]);
  const second = await logged(() => endLeftProcesses(made.ctx));
  assert.deepEqual(made.signals, strayed.map(({ pid }) => `SIGTERM ${pid}`));
  assert.deepEqual(second, ["ticket:serve: HEY-1: ended 16 processes left in its deleted worktree\n"]);
  const third = await logged(() => endLeftProcesses(made.ctx));
  assert.deepEqual([made.signals.length, third], [16, []], "a process told to end is not told again");
});

test("HEY-246: a process that was only seen once, then lived on in a directory restored, is not ended", async () => {
  const made = board({ procs: [proc(200, `${ROOT}/HEY-1/atomaut (deleted)`)] });
  await endLeftProcesses(made.ctx);
  made.procs[0] = proc(200, `${ROOT}/HEY-1/atomaut`, { group: OTHER });
  await endLeftProcesses(made.ctx);
  assert.deepEqual(made.signals, []);
});

test("HEY-246: SIGKILL follows 10 seconds later for the same pid and start time, and never for a pid another process took", async () => {
  const made = board({ procs: [proc(200, `${ROOT}/HEY-1/a (deleted)`), proc(201, `${ROOT}/HEY-1/b (deleted)`)] });
  await endLeftProcesses(made.ctx);
  await endLeftProcesses(made.ctx);
  assert.equal(made.later.length, 1);
  made.procs[1] = proc(201, "/home/me", { started: 99_999 });
  await made.later[0]();
  assert.deepEqual(made.signals, ["SIGTERM 200", "SIGTERM 201", "SIGKILL 200"]);
});

test("HEY-246: a reused pid is a new process and is seen afresh", async () => {
  const made = board({ procs: [proc(200, `${ROOT}/HEY-1/a (deleted)`)] });
  await endLeftProcesses(made.ctx);
  made.procs[0] = proc(200, `${ROOT}/HEY-1/a (deleted)`, { started: 77_777 });
  await endLeftProcesses(made.ctx);
  assert.deepEqual(made.signals, []);
});

test("HEY-246: a run the queue holds as live keeps its worker's processes, and a pane list that cannot be read stops the whole pass, said once", async () => {
  const live = board({ procs: [proc(200, `${ROOT}/HEY-1/a (deleted)`)], live: ["HEY-1"] });
  await endLeftProcesses(live.ctx);
  await endLeftProcesses(live.ctx);
  assert.deepEqual(live.signals, []);
  const doubt = board({ procs: [proc(200, `${ROOT}/HEY-1/a (deleted)`)], listFails: true });
  const lines = await logged(async () => { for (let pass = 0; pass < 3; pass += 1) await endLeftProcesses(doubt.ctx); });
  assert.deepEqual(doubt.signals, []);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^ticket:serve: the processes of finished runs were not checked \(herdr is not answering\); nothing was ended\n$/);
});

test("HEY-246: where no processes can be listed (no /proc) the pass does nothing", async () => {
  const made = board({ procs: [] });
  assert.deepEqual(await logged(() => endLeftProcesses(made.ctx)), []);
});

test("HEY-261: a ticket process is never a stray, whatever its directory: its own pass stops it", () => {
  const unit = { group: "atomaut-ticket-HEY_1-web.service" };
  assert.deepEqual(strays([proc(1, `${ROOT}/HEY-1/atomaut (deleted)`, unit), proc(2, `${ROOT}/HEY-1/atomaut`, unit)], world()), []);
});

test("HEY-676: a process in the bare scope of an open pane's run is never ended", async () => {
  const host = fakeHost({ 4000: { cgroup: `/runs.slice/${FIRST_RUN}/agent`, score: 500, children: [] } });
  const panes = await openPanes({ settings: { herdrSession: "s" }, herdrCall } as unknown as PoolContext, host.seams);
  const group = FIRST_RUN.replace(/-(\d+)\.scope$/, "-bare-$1.scope");
  assert.deepEqual(strayPids([proc(1, `${ROOT}/HEY-1/x (deleted)`, { group })], { panes }), []);
});
