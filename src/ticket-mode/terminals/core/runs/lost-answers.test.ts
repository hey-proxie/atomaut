/** HEY-698: what each operation does when hc's answer never comes, and when the terminal is no longer the run's; on a fake socket. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, test } from "node:test";

import { temporaryDirectory } from "../../../../lib/temporary-fixture.ts";
import type { StartOrder } from "../../index.types.ts";
import { isUnanswered } from "../../unanswered.ts";
import { fakeCore } from "../client/fake-core.test.support.ts";
import type { Ending, FakeAnswer, FakeCall } from "../client/fake-core.test.support.types.ts";
import { coreTerminals } from "./core-terminals.ts";
import { boardLabel } from "./ids.ts";
import type { CoreHost } from "./index.types.ts";
import { isWord } from "./refusals.ts";
import { turnFile } from "./turns.ts";

const PANE = "core:t1:41";
const NOW = 1000;

/** A fake core, ended with its test, whose host is changed by `over` and whose `answers` are given by method, each call taking the next one and the last one staying. */
/** What the tests have started, ended after each one. */
const ends: Ending[] = [];
afterEach(async () => {
  for (const end of ends.splice(0)) await end();
});

async function rig(answers: Record<string, FakeAnswer[]>, over: Partial<CoreHost> = {}) {
  const state = temporaryDirectory("hc-state-");
  const labels = { atomaut: boardLabel(over.stateFolder ?? state), "atomaut-run": "t-1" };
  const record = { address: "t1", state: "live", pid: 41, labels };
  const given: Record<string, FakeAnswer[]> = { "terminal.get": [{ result: record }], "terminal.read": [{ result: { text: "> " } }], ...answers };
  const core = await fakeCore(({ method }: FakeCall) => {
    const queue = given[method] ?? [{ result: {} }];
    return (queue.length > 1 ? queue.shift() : queue[0]) as FakeAnswer;
  });
  const terminals = coreTerminals({ socket: core.socket, stateFolder: state, runFolder: (name) => path.join(state, name), environment: { PATH: "/bin", SECRET_KEY: "no" }, waits: { gateMs: 100, takenMs: 100, lookMs: 10 }, now: undefined, ...over });
  ends.push(async () => {
    await core.stop();
  });
  const asked = () => core.calls.map(({ method }) => method);
  return { core, terminals, state, record, labels, asked };
}

const LOST: FakeAnswer = { hangUp: true };
const word = (expected: string) => (error: unknown) => isWord(error, expected);
const order = (over: Partial<StartOrder> = {}): StartOrder => ({ name: "t-1", folder: "/work", env: { KEY: "NBF-1" }, agentArguments: ["--model", "x"], what: "NBF-1", beforeAgent: async () => {}, ...over });

function writeTurn(state: string, turn: object): void {
  mkdirSync(path.dirname(turnFile(state, "t-1")), { recursive: true });
  writeFileSync(turnFile(state, "t-1"), JSON.stringify(turn));
}

test("HEY-698: a lost get, read, kill and rm are each asked once more", async () => {
  const probe = await rig({});
  const again = await rig({ "terminal.read": [LOST, { result: { text: "a\nb" } }], "terminal.kill": [LOST, { result: {} }], "terminal.rm": [LOST, { result: {} }] });
  const record = { ...probe.record, labels: { ...probe.labels, atomaut: boardLabel(again.state) } };
  const { terminals, asked } = await rig({ "terminal.get": [LOST, { result: record }], "terminal.read": [LOST, { result: { text: "a\nb" } }], "terminal.kill": [LOST, { result: record }], "terminal.rm": [LOST, { result: {} }] }, { stateFolder: again.state });
  assert.equal(await terminals.read(PANE, { part: "screenTail", lines: 1 }), "b");
  await terminals.close(PANE);
  assert.deepEqual(asked(), ["terminal.get", "terminal.get", "terminal.read", "terminal.read", "terminal.get", "terminal.kill", "terminal.kill", "terminal.rm", "terminal.rm"]);
});

test("HEY-698: a removal that finds nothing is done, and any other refusal of it is passed on", async () => {
  const gone = await rig({ "terminal.rm": [{ kind: "not_found" }] });
  await gone.terminals.close(PANE);
  const held = await rig({ "terminal.rm": [{ kind: "live" }] });
  await assert.rejects(held.terminals.close(PANE), word("live"));
});

test("HEY-698: a refused get is not asked again", async () => {
  const { terminals, asked } = await rig({ "terminal.get": [{ kind: "unavailable" }] });
  await assert.rejects(terminals.read(PANE, { part: "screen" }));
  assert.deepEqual(asked(), ["terminal.get"]);
});

test("HEY-698: a terminal of the board's that names no run is no run", async () => {
  const { record, state, labels } = await rig({});
  const unnamed = { ...record, labels: { atomaut: labels.atomaut } };
  const { terminals } = await rig({ "terminal.list": [{ result: { terminals: [unnamed] } }] }, { stateFolder: state });
  assert.deepEqual(await terminals.list(), []);
});

test("HEY-698: closing a run that had ended forgets its record, and says there was no run", async () => {
  const probe = await rig({});
  const ended = { ...probe.record, state: "finished", labels: { ...probe.labels, atomaut: boardLabel(probe.state) } };
  const { terminals, asked } = await rig({ "terminal.get": [{ result: ended }] }, { stateFolder: probe.state });
  await assert.rejects(terminals.close(PANE), word("workspace_not_found"));
  assert.deepEqual(asked(), ["terminal.get", "terminal.rm"]);
});

test("HEY-698: another process's terminal is not closed", async () => {
  const { terminals, asked } = await rig({});
  for (const id of ["core:t1:42", "w1", "core:t1:0"]) await assert.rejects(terminals.close(id), word("workspace_not_found"));
  assert.deepEqual(asked(), ["terminal.get"]);
});

test("HEY-698: a lost listing is asked once more, and one lost twice is null", async () => {
  const once = await rig({ "terminal.list": [LOST, { result: { terminals: [] } }] });
  assert.deepEqual(await once.terminals.list(), []);
  const never = await rig({ "terminal.list": [LOST] });
  assert.equal(await never.terminals.list(), null);
  assert.deepEqual(never.asked(), ["terminal.list", "terminal.list"]);
});

test("HEY-698: a lost send counts when the run's turn shows a prompt taken since", async () => {
  const { terminals, state, asked } = await rig({ "terminal.send": [LOST] }, { now: () => NOW });
  writeTurn(state, { state: "working", session: "s", at: NOW, promptedAt: NOW });
  await terminals.prompt(PANE, "go on");
  assert.equal(asked().filter((method) => method === "terminal.send").length, 1);
});

const NO_TURN_SINCE = { "no turn file": null, "no prompt in it": { state: "idle", session: null, at: 1, promptedAt: null }, "an older prompt": { state: "working", session: null, at: 1, promptedAt: 1 } };

for (const [why, turn] of Object.entries(NO_TURN_SINCE)) {
  test(`HEY-698: a lost send with ${why} is unanswered, and is not sent again`, async () => {
    const { terminals, state, asked } = await rig({ "terminal.send": [LOST] });
    if (turn !== null) writeTurn(state, turn);
    await assert.rejects(terminals.prompt(PANE, "go on"), isUnanswered);
    assert.deepEqual(asked(), ["terminal.get", "terminal.read", "terminal.send"]);
  });
}

test("HEY-698: lost keys are unanswered and never sent again", async () => {
  const { terminals, asked } = await rig({ "terminal.keys": [LOST] });
  await assert.rejects(terminals.press(PANE, ["enter"]), isUnanswered);
  assert.deepEqual(asked(), ["terminal.get", "terminal.keys"]);
});

const REFUSALS = [["blocked", "agent_blocked"], ["finished", "pane_not_found"], ["not_found", "pane_not_found"], ["unavailable", "unavailable"]] as const;

for (const [kind, said] of REFUSALS) {
  test(`HEY-698: a send and keys refused as ${kind} carry herdr's word ${said}`, async () => {
    const { terminals } = await rig({ "terminal.send": [{ kind }], "terminal.keys": [{ kind }] });
    await assert.rejects(terminals.prompt(PANE, "go"), word(said));
    await assert.rejects(terminals.press(PANE, ["enter"]), word(said));
  });
}

const NOT_THE_RUN: Readonly<Record<string, object>> = { "another process": { pid: 42 }, "a finished record": { state: "finished" }, "a kept terminal": { keep: true }, "no process": { pid: null }, "no run label": { labels: {} }, "another machine's": { address: "machine/t1" } };

for (const [what, over] of Object.entries(NOT_THE_RUN)) {
  test(`HEY-698: ${what} is typed at by nothing and has no pid`, async () => {
    const { record, state } = await rig({});
    const { terminals, asked } = await rig({ "terminal.get": [{ result: { ...record, ...over } }] }, { stateFolder: state });
    await assert.rejects(terminals.prompt(PANE, "go"), word("pane_not_found"));
    assert.equal(await terminals.claudePid(PANE, () => ""), null);
    assert.deepEqual(asked(), ["terminal.get", "terminal.get"]);
  });
}

test("HEY-698: another board's terminal is typed at by nothing", async () => {
  const { record } = await rig({});
  const other = await rig({ "terminal.get": [{ result: record }] });
  await assert.rejects(other.terminals.prompt(PANE, "go"), word("pane_not_found"));
  assert.deepEqual(other.asked(), ["terminal.get"]);
});

test("HEY-698: a pid that cannot be asked for rejects, and is not null", async () => {
  const { terminals } = await rig({ "terminal.get": [LOST] });
  await assert.rejects(terminals.shellPid(PANE, () => ""), isUnanswered);
});

test("HEY-698: a lost answer to terminal.run with no terminal to show for it fails the start, run once", async () => {
  const { terminals, asked } = await rig({ "terminal.run": [LOST], "terminal.list": [{ result: { terminals: [] } }] });
  await assert.rejects(terminals.start(order()), (error) => isUnanswered(error) && /could not start Claude for NBF-1/.test(String(error)));
  assert.deepEqual(asked(), ["terminal.run", "terminal.list"]);
});

test("HEY-698: a lost answer to terminal.run goes on with the one terminal of that start", async () => {
  const { terminals, asked, core } = await rig({ "terminal.run": [LOST], "terminal.list": [{ result: { terminals: [{ address: "t1", state: "live", pid: 41, labels: {} }] } }] });
  const panes: string[] = [];
  await assert.rejects(terminals.start(order({ beforeAgent: async (pane) => { panes.push(pane); } })), /did not take its environment/);
  assert.deepEqual(panes, [PANE]);
  assert.equal(asked().filter((method) => method === "terminal.run").length, 1);
  const [run, list] = core.calls;
  assert.deepEqual(list?.params.labels, run?.params.labels, "the lookup is by this start's own labels");
});

test("HEY-698: a gate nobody takes ends the terminal and removes the gate file", async () => {
  const probe = await rig({});
  const { record } = probe;
  const gateAtKill: string[] = [];
  const other = await rig({ "terminal.run": [{ result: record }], "terminal.kill": [{ chunks: (id) => { gateAtKill.push(...readdirSync(folder)); return [`${JSON.stringify({ jsonrpc: "2.0", id, result: {} })}\n`]; } }] });
  let written = "";
  let mode = 0;
  const folder = path.join(other.state, "t-1");
  const peek = setInterval(() => {
    const [gate] = existsSync(folder) ? readdirSync(folder).filter((name) => !name.endsWith(".new")) : [];
    if (gate === undefined) return;
    written = readFileSync(path.join(folder, gate), "utf8");
    mode = statSync(path.join(folder, gate)).mode & 0o777;
  }, 5);
  await assert.rejects(other.terminals.start(order()), /did not take its environment in 100 ms/);
  clearInterval(peek);
  assert.deepEqual([written, mode], ["export PATH='/bin'\nexport KEY='NBF-1'\nexport TERM='xterm-256color'\nexport COLORTERM='truecolor'\n", 0o600]);
  assert.deepEqual(readdirSync(folder), []);
  assert.deepEqual(other.asked(), ["terminal.run", "terminal.kill", "terminal.rm"]);
  assert.deepEqual(gateAtKill, [], "the gate is gone before the terminal is ended");
  const [run] = other.core.calls;
  assert.deepEqual([run?.params.no_parent, run?.params.keep, run?.params.env, run?.params.rm, run?.params.name], [true, undefined, undefined, undefined, undefined]);
  assert.deepEqual(probe.asked(), []);
});

const NO_LIVE_PROCESS = { "no pid": { pid: null }, "a finished record": { state: "finished" } };

for (const [what, over] of Object.entries(NO_LIVE_PROCESS)) {
  test(`HEY-698: a start answered with ${what} fails and ends the terminal`, async () => {
    const { record } = await rig({});
    const { terminals, asked } = await rig({ "terminal.run": [{ result: { ...record, ...over } }] });
    await assert.rejects(terminals.start(order()), /has no live process/);
    assert.deepEqual(asked(), ["terminal.run", "terminal.kill", "terminal.rm"]);
  });
}

test("HEY-698: a run that is started reads as working until it says otherwise, and not as its last process did", async () => {
  const probe = await rig({});
  const again = await rig({});
  const record = { ...probe.record, labels: { ...probe.labels, atomaut: boardLabel(again.state) } };
  const { terminals } = await rig({ "terminal.run": [{ result: record }], "terminal.list": [{ result: { terminals: [record] } }] }, { stateFolder: again.state });
  writeTurn(again.state, { state: "idle", session: "old", at: 1, promptedAt: null });
  const seen: unknown[] = [];
  const listed = async () => { const runs = await terminals.list(); return runs?.map(({ status }) => status); };
  await assert.rejects(terminals.start(order({ beforeAgent: async () => { seen.push(await listed()); } })), /did not take its environment/);
  seen.push(await listed(), [...(await terminals.sessions())]);
  assert.deepEqual(seen, [["unknown"], ["working"], []]);
});

test("HEY-698: a pass of the watch says why hc could not be asked, and no other listing does", async () => {
  const { terminals } = await rig({ "terminal.list": [LOST] });
  const said: string[] = [];
  const write = process.stderr.write;
  ends.push(() => Object.assign(process.stderr, { write }));
  Object.assign(process.stderr, { write: (line: string) => {
    said.push(line);
    return true;
  } });
  await terminals.list();
  assert.deepEqual(said, []);
  await terminals.list({ watch: true });
  assert.match(said.join(""), /could not be asked for its runs: terminal\.list/);
});

test("HEY-698: a terminal that cannot be ended does not replace the start's own reason", async () => {
  const { record } = await rig({});
  const { terminals } = await rig({ "terminal.run": [{ result: record }], "terminal.kill": [{ kind: "unavailable" }] });
  await assert.rejects(terminals.start(order({ beforeAgent: async () => { throw new Error("no scope"); } })), /no scope/);
});
