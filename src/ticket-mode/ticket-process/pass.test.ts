// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the code host and systemd are injected; the pool is driven over fakes and its state is in a throwaway folder
/** HEY-261: the board logs what happens to a ticket's processes, tells the run, and stops those of a ticket that has ended */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { logged } from "../pool-tracker/pool-blocker-cleared.test.support.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { herdrName } from "../pool/pool.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";
import { fakeHost } from "../run-scope/scope-fixture.ts";
import { BRIEF_FILE } from "../worker-files/worker-files.ts";
import { fakeMachine, HOUR, MINUTE, recorded, specWith, START, stateWith } from "./process.test.support.ts";
import { ticketFilesDirectory } from "./record.ts";
import type { ProcessState } from "./record.types.ts";

const KEY = "NBF-1";
const UNIT = "atomaut-ticket-NBF_1-web.service";
const PULL = { repo: "o/r", url: "https://github.com/o/r/pull/1" };

/** A board whose ticket NBF-1 runs, with a live process `web`, and the machine it is on; its herdr answers nothing when `herdrFails`. `over` changes the ticket's entry; `pass` is one minute's sweep of a board, by default this one. */
async function boardWith({ herdrFails = false }: Readonly<{ herdrFails?: boolean }> = {}) {
  const machine = fakeMachine();
  const made = poolFixture({ now: () => machine.clock.now });
  await made.pool.tick();
  made.status.set(herdrName(KEY), "working");
  const directory = recorded(made.settings.stateDir, KEY);
  machine.live.add(UNIT);
  const herdr = herdrFails ? { herdr: () => { throw new Error("herdr is not answering"); } } : {};
  const board = () => made.restart({ runScopes: { ...fakeHost({}).seams, processes: machine.machine }, ...herdr });
  const pool = board();
  const change = (over: Partial<Entry> | null): void => {
    const queue = made.store.get();
    made.store.set({ ...queue, entries: queue.entries.flatMap((entry) => (over === null ? [] : [{ ...entry, ...over }])) });
  };
  const say = (state: Partial<ProcessState>): void => void recorded(made.settings.stateDir, KEY, { state: stateWith(state) });
  const steps = () => logOf(made.store.get(), KEY).flatMap((event) => (event.kind === "ticket-process" ? [[event.step, event.detail]] : []));
  const prompts = () => made.herdr.calls.filter((commandArguments) => commandArguments.includes("prompt")).map((commandArguments) => commandArguments.join(" ")).filter((text) => text.includes("process web"));
  return { ...made, machine, dir: directory, board, change, say, steps, prompts, pass: async (on = pool) => { await logged(() => on.keepRunsCapped()); } };
}

const finished = (over: Partial<Entry>): Partial<Entry> => ({ phase: "finished", workspace: undefined, ...over });

testEach("HEY-261: a ticket that has ended has its process stopped on the second pass, with one event", [
  { name: "dismissed or removed", over: null },
  { name: "merged", over: finished({ outcome: { kind: "ready-pr", prs: [PULL] }, pullStates: { [PULL.url]: "merged" } }) },
  { name: "cancelled with a pull request still open", over: finished({ outcome: { kind: "ready-pr", prs: [PULL] }, trackerState: "canceled" }) },
  { name: "done with nothing to merge", over: finished({ outcome: { kind: "checked", reason: "" } }) },
] as { name: string; over: Partial<Entry> | null }[], async ({ over }) => {
  const made = await boardWith();
  made.change(over);
  await made.pass();
  assert.deepEqual(made.machine.stopped, [], "a merge and the next step's requeue may be two writes");
  await made.pass();
  assert.deepEqual(made.machine.stopped, [UNIT]);
  await made.pass();
  await made.pass();
  assert.deepEqual(made.steps(), [["started", "port 8080, limit 6h"], ["ticket-ended", ""]]);
  assert.deepEqual(made.prompts(), []);
});

testEach("HEY-261: a ticket that goes on keeps its process", [
  { name: "running", over: {} },
  { name: "parked for a person", over: { phase: "finished", workspace: "w1", outcome: { kind: "needs-human", reason: "x" } } },
  { name: "waiting for a person after a restart of herdr took its pane", over: finished({ outcome: { kind: "needs-human", reason: "x" } }) },
  { name: "crashed", over: finished({ outcome: { kind: "crashed", reason: "x" } }) },
  { name: "queued for its next step", over: { phase: "queued", workspace: undefined } },
  { name: "queued again on another model", over: { phase: "queued", workspace: undefined, model: "opus" } },
  { name: "with a pull request open", over: finished({ outcome: { kind: "ready-pr", prs: [PULL] } }) },
] as { name: string; over: Partial<Entry> }[], async ({ over }) => {
  const made = await boardWith();
  made.change(over);
  for (let pass = 0; pass < 3; pass += 1) await made.pass();
  assert.deepEqual([made.machine.stopped, made.steps().map(([step]) => step)], [[], ["started"]]);
});

test("HEY-261: a ticket that read as ended once and then went on is not stopped", async () => {
  const made = await boardWith();
  made.change(finished({ outcome: { kind: "checked", reason: "" } }));
  await made.pass();
  made.change({ phase: "queued" });
  await made.pass();
  made.change(finished({ outcome: { kind: "checked", reason: "" } }));
  await made.pass();
  assert.deepEqual(made.machine.stopped, []);
});

test("HEY-261: an ended ticket's process is stopped even while herdr does not answer", async () => {
  const made = await boardWith({ herdrFails: true });
  made.change(null);
  await made.pass();
  await made.pass();
  assert.deepEqual(made.machine.stopped, [UNIT]);
});

test("HEY-261: a board that restarted stops nothing of a running ticket and logs nothing twice", async () => {
  const made = await boardWith();
  await made.pass();
  const restarted = made.board();
  await made.pass(restarted);
  await made.pass(restarted);
  assert.deepEqual([made.machine.stopped, made.steps().length], [[], 1]);
});

testEach("HEY-261: an end the run did not ask for is one event and one message to a running run", [
  { name: "a crash loop", state: { status: "failed", failures: 4, detail: "exit 1" }, step: ["failed", "exit 1"], says: /process web failed and is not started again \(exit 1\)\. Its last log line: "Error: no such file"\. Read more with `atomaut process log web`/ },
  { name: "the limit", state: { status: "limit" }, step: ["limit", ""], says: /process web was stopped at its time limit\./ },
  { name: "its own end", state: { status: "ended", detail: "exit 0" }, step: ["ended", "exit 0"], says: /process web ended by itself \(exit 0\)\./ },
  { name: "a unit that is gone", state: {}, step: ["lost", ""], says: /process web is gone/ },
] as { name: string; state: Partial<ProcessState>; step: string[]; says: RegExp }[], async ({ state, step, says }) => {
  const made = await boardWith();
  await made.pass();
  writeFileSync(join(made.dir, "output.log"), "listening\nError: no such\tfile\n");
  made.say(state);
  made.machine.live.delete(UNIT);
  made.machine.clock.now += 2 * MINUTE;
  await made.pass();
  await made.pass();
  assert.deepEqual(made.steps(), [["started", "port 8080, limit 6h"], step]);
  assert.equal(made.prompts().length, 1);
  assert.match(made.prompts()[0]!, says);
});

test("HEY-261: a parked run is not typed into when its process fails, and the event is still logged", async () => {
  const made = await boardWith();
  made.change({ phase: "finished", workspace: "w1", outcome: { kind: "needs-human", reason: "x" } } as Partial<Entry>);
  made.say({ status: "failed", detail: "exit 1" });
  await made.pass();
  assert.deepEqual([made.steps().map(([step]) => step), made.prompts()], [["started", "failed"], []]);
});

test("HEY-261: a stop the run asked for is logged and not told, and a new start of the name is a new event", async () => {
  const made = await boardWith();
  await made.pass();
  made.say({ status: "stopped" });
  await made.pass();
  made.say({ begun: START + HOUR });
  await made.pass();
  assert.deepEqual([made.steps().map(([step]) => step), made.prompts()], [["started", "stopped", "started"], []]);
});

test("HEY-261: a process just recorded, whose unit is not up yet, is not called lost", async () => {
  const made = await boardWith();
  made.machine.live.clear();
  await made.pass();
  assert.deepEqual(made.steps().map(([step]) => step), ["started"]);
});

test("HEY-261: a unit with no record is stopped when its ticket is this board's, and left alone and said once when it is not", async () => {
  const made = await boardWith();
  mkdirSync(ticketFilesDirectory(made.settings.stateDir, "NBF-7"), { recursive: true });
  made.machine.live.add("atomaut-ticket-NBF_7-old.service").add("atomaut-ticket-ELSE_9-web.service");
  const pool = made.board();
  const lines = await logged(async () => { await pool.keepRunsCapped(); await pool.keepRunsCapped(); });
  assert.deepEqual(made.machine.stopped, ["atomaut-ticket-NBF_7-old.service"]);
  assert.equal(lines.filter((line) => line.includes("atomaut-ticket-ELSE_9-web.service is a process of a ticket this board does not have")).length, 1);
});

testEach("HEY-261: a ticket whose processes cannot be read is said once and its unit is left, while the other tickets are looked after", [
  { name: "its folder", spoil: (folder: string) => { renameSync(dirname(folder), `${dirname(folder)}-aside`); writeFileSync(dirname(folder), ""); } },
  { name: "a spec that is cut short", spoil: (folder: string) => writeFileSync(join(folder, "spec.json"), '{ "name": "we') },
  { name: "a state that is none", spoil: (folder: string) => writeFileSync(join(folder, "state.json"), "{}") },
  { name: "a state that is a folder", spoil: (folder: string) => { rmSync(join(folder, "state.json")); mkdirSync(join(folder, "state.json")); } },
], async ({ spoil }) => {
  const made = await boardWith();
  recorded(made.settings.stateDir, "NBF-7");
  made.machine.live.add("atomaut-ticket-NBF_7-web.service");
  spoil(made.dir);
  made.change(null);
  const pool = made.board();
  const lines = await logged(async () => { await pool.keepRunsCapped(); await pool.keepRunsCapped(); });
  assert.deepEqual(made.machine.stopped, ["atomaut-ticket-NBF_7-web.service"], "the ended ticket that can be read");
  assert.equal(lines.filter((line) => /NBF-1: its processes were not checked and are left as they are \(.* cannot be read: /.test(line)).length, 1);
});

test("HEY-261: when the tickets' folder cannot be read, the pass says so and stops nothing, and goes on once it can", async () => {
  const made = await boardWith();
  made.change(null);
  const tickets = dirname(ticketFilesDirectory(made.settings.stateDir, KEY));
  const pool = made.board();
  renameSync(tickets, `${tickets}-aside`);
  writeFileSync(tickets, "");
  const lines = await logged(async () => { await pool.keepRunsCapped(); await pool.keepRunsCapped(); });
  assert.equal(lines.filter((line) => /the processes of the tickets were not checked \(.*tickets cannot be read: /.test(line)).length, 1);
  assert.deepEqual(made.machine.stopped, []);
  rmSync(tickets);
  renameSync(`${tickets}-aside`, tickets);
  await made.pass(pool);
  await made.pass(pool);
  assert.deepEqual(made.machine.stopped, [UNIT]);
});

test("HEY-261: the brief of a ticket whose processes cannot be read says so, and the run starts", async () => {
  const made = poolFixture({ now: () => START });
  writeFileSync(join(recorded(made.settings.stateDir, KEY), "state.json"), "");
  await made.pool.tick();
  const brief = readFileSync(join(ticketFilesDirectory(made.settings.stateDir, KEY), BRIEF_FILE), "utf8");
  assert.match(brief, /\n## This ticket's processes\n[\s\S]*could not be read: .*state\.json cannot be read: /);
  assert.equal(made.store.get().entries[0]?.phase, "running");
});

test("HEY-261: a systemd that does not answer stops nothing, is said once, and does not stop the passes after it", async () => {
  const made = await boardWith();
  made.change(null);
  const processes = { ...made.machine.machine, liveUnits: async () => { throw new Error("no bus"); } };
  let listed = 0;
  const pool = made.restart({ runScopes: { ...fakeHost({}).seams, processes, scopes: async () => { listed += 1; return []; } } });
  const lines = await logged(async () => { await pool.keepRunsCapped(); await pool.keepRunsCapped(); });
  assert.equal(lines.filter((line) => line.includes("the processes of the tickets were not checked (no bus)")).length, 1);
  assert.deepEqual([made.machine.stopped, listed], [[], 2]);
});

test("HEY-261: the brief of a ticket with a process lists it for the next session, and one without says nothing", async () => {
  const made = poolFixture({ keys: ["NBF-1", "NBF-2"], now: () => START + HOUR });
  recorded(made.settings.stateDir, "NBF-1", { spec: specWith(), state: stateWith({ failures: 1 }) });
  await made.pool.tick();
  const brief = (key: string): string => readFileSync(join(ticketFilesDirectory(made.settings.stateDir, key), BRIEF_FILE), "utf8");
  assert.match(brief("NBF-1"), /\n## This ticket's processes\n[\s\S]*\n- web: running, port 8080, 5h 0m left, 1 failed try\n/);
  assert.doesNotMatch(brief("NBF-2"), /This ticket's processes/);
});
