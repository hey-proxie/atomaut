import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import type { CheckRecord } from "../after-merge/checks.ts";
import { afterMergeChecksPath, loadChecks, saveChecks } from "../after-merge/store.ts";
import { PLACES_KEPT_FOR_PEOPLE } from "../dependency-updates/request.ts";
import type { QueueStore } from "../pool/pool.ts";
import { herdrName } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import type { Queue, WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { MAX_WRITER_RUNS } from "../queue/queue-entries-and-outcomes.ts";
import { dismissWriter, queueWriter, writerEnded } from "../queue-store/queue.ts";
import { CREATED_FILE } from "../run-filing/writer/created-tickets.ts";
import { ticketDirectory, writerDirectory } from "../ticket-source/ticket-paths.ts";
import type { Heard, WorldGiven } from "./pool-check-work.types.ts";

const HOUR = 60 * 60_000;
const START = 10 * HOUR;
const TITLE = "Record the start page twice";

const settledAll = async (): Promise<void> => poolWorkSettled();

const check = (id: string, over: Partial<CheckRecord> = {}): CheckRecord => ({
  id, key: id.split("#", 1)[0], url: null, line: "Two recordings show no blank frame.", owner: null, runner: "agent", evidence: "the two recordings", listedAt: 1000, state: "open", ...over,
});
const planned = (id: string, title = TITLE): CheckRecord => check(id, { runner: "ticket", work: { title, from: "plan" } });

/** A board whose one check's verifier run has ended on `outcome`. */
async function verdictOn(outcome: Record<string, unknown>) {
  const board = world([check("A-1#1")]);
  await board.sweep();
  await board.tick();
  await board.answers(board.verifiers()[0].id, outcome);
  return board;
}

/** A pool over fakes with a ticket writer and a checks file holding `checks`, every one of whose changes is installed. `writer`, `states`, `queueWritten` and `plan` change the world (`WorldGiven`). */
function world(checks: readonly CheckRecord[], { writer = true, states = new Map(), queueWritten, plan }: WorldGiven = {}) {
  const clock = { at: START };
  const reads: string[][] = [];
  const queued: (readonly string[])[] = [];
  const fake = createFakeTracker();
  const source: TicketSource = { assigned: fake.assigned, read: fake.read, download: fake.download, keywords: fake.keywords,
    stateTypes: async (keys) => { reads.push([...keys]); return new Map(keys.flatMap((key) => (states.has(key) ? [[key, present(states.get(key), "the tracker state of the ticket")] as const] : []))); } };
  const made = poolFixture({ keys: [], max: 3, now: () => clock.at, source,
    tickets: { ...(plan !== undefined && { plan }), ...(writer && { writer: { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}." } }) } });
  const write: PoolDependencies["queueWritten"] = async (keys) => { queued.push(keys); return { queued: keys.length }; };
  const pool = made.restart({ runChoice: () => ({ model: "opus", effort: "high" }), ...(queueWritten !== "none" && { queueWritten: queueWritten ?? write }) });
  const path = afterMergeChecksPath(made.settings.stateDir);
  saveChecks(path, { checks: Object.fromEntries(checks.map((one) => [one.id, one])) });
  const runLog = Object.fromEntries(checks.map(({ key }) => [key, [{ kind: "merged" as const, url: "https://github.com/a11ign/control/pull/9", at: START - 2 * HOUR }]]));
  made.store.set({ ...made.store.get(), runLog } as Queue);
  const writers = (): readonly WriterRun[] => made.store.get().writers ?? [];
  const quick = () => writers().filter((one) => one.mode === "quick");
  const verifiers = () => writers().filter((one) => one.mode === "verify");
  const sweep = async () => { await pool.refreshTracker(); await settledAll(); };
  const tick = async () => { await pool.tick(); await settledAll(); };
  const answers = async (id: string, outcome: Record<string, unknown>) => {
    writeFileSync(join(writerDirectory(made.settings, id), "outcome.json"), JSON.stringify(outcome));
    made.status.set(herdrName(`writer-${id}`), "working");
    await tick();
    made.status.set(herdrName(`writer-${id}`), "idle");
    await tick();
  };
  const endWithKeys = (id: string, keys: readonly string[], failure?: string) => made.store.set(writerEnded(made.store.get(), id, { ended: { tickets: keys.map((key) => ({ key, url: null, inPick: null })), ...(failure !== undefined && { failure }) }, now: clock.at }));
  return { ...made, source, pool, clock, reads, queued, path, writers, quick, verifiers, sweep, tick, answers, endWithKeys, checks: () => loadChecks(path).checks };
}

test("HEY-470: a planned line that needs work gives one follow-up request at merge, queued to be planned, and no verifier run", async () => {
  const merged = world([], { plan: "plan" });
  const directory = ticketDirectory(merged.settings, "NBF-9");
  mkdirSync(join(directory, "paths"), { recursive: true });
  writeFileSync(join(directory, "paths", "NBF-9-plan.md"), "# Plan\n\n## After-merge checks\n\n- `Two recordings show no blank frame.`\n  - Runner: ticket\n  - Ticket: Record the start page twice\n  - Evidence: the two recordings\n");
  const entry = { ticket: { key: "NBF-9", url: "https://linear.app/x/NBF-9" }, phase: "finished", finishedAt: START - 2 * HOUR, afterMerge: [{ line: "Two recordings show no blank frame.", owner: null }] };
  merged.store.set({ ...merged.store.get(), entries: [entry], runLog: { "NBF-9": [{ kind: "merged", url: "https://github.com/a11ign/control/pull/9", at: START - 2 * HOUR }] } } as unknown as Queue);
  await merged.sweep();
  const [request] = merged.quick();
  assert.deepEqual([merged.quick().length, merged.verifiers().length, request.agent], [1, 0, "board"]);
  assert.deepEqual(request.queueAfter, { model: "opus", effort: "high", plan: true });
  assert.ok(request.request.includes("Two recordings show no blank frame.") && request.request.includes("Evidence: the two recordings"), request.request);
  assert.equal(merged.checks()["NBF-9#1"].work?.request, request.id);
});

test("HEY-470: a verifier's needs-work files one request once, and the ticket it writes is queued", async () => {
  const board = world([check("A11-310#1")]);
  await board.sweep();
  await board.tick();
  const [verifier] = board.verifiers();
  await board.answers(verifier.id, { kind: "needs-work", ticket: TITLE, evidence: "no recording of this release exists" });
  assert.deepEqual([board.checks()["A11-310#1"].state, board.checks()["A11-310#1"].runner], ["open", "ticket"]);
  await board.sweep();
  await board.sweep();
  assert.equal(board.quick().length, 1, "one request, however many sweeps");
  const [request] = board.quick();
  assert.ok(request.request.includes("What the verifier said was missing: no recording of this release exists"), request.request);
  assert.equal(board.verifiers().length, 1, "no further verifier run while the work waits");
  assert.deepEqual(request.queueAfter, { model: "opus", effort: "high", plan: true });
});

test("HEY-470: two checks of one title, differing in case, share one request; a third that joins later files none; a check that only reads still goes to a verifier", async () => {
  const board = world([planned("A-1#1"), planned("B-1#1", TITLE.toUpperCase()), check("R-1#1")]);
  await board.sweep();
  assert.deepEqual(board.verifiers().map(({ checks }) => checks), [["R-1#1"]]);
  const [request] = board.quick();
  assert.equal(board.quick().length, 1);
  assert.ok(request.request.includes("A-1#1") && request.request.includes("B-1#1") && !request.request.includes("R-1#1"), request.request);
  saveChecks(board.path, { checks: { ...board.checks(), "C-1#1": planned("C-1#1") } });
  await board.sweep();
  assert.equal(board.quick().length, 1);
  assert.equal(board.checks()["C-1#1"].work?.request, request.id);
});

test("HEY-470: a completed work ticket sends the check back to a verifier run, which closes it", async () => {
  const states = new Map([["N-1", "started"]]);
  const board = world([planned("A-1#1")], { states });
  await board.sweep();
  board.endWithKeys(board.quick()[0].id, ["N-1"]);
  await board.sweep();
  assert.deepEqual(board.checks()["A-1#1"].work?.tickets, ["N-1"]);
  assert.equal(board.verifiers().length, 0);
  states.set("N-1", "completed");
  board.clock.at += 5 * 60_000;
  await board.sweep();
  assert.deepEqual([board.checks()["A-1#1"].runner, board.checks()["A-1#1"].work?.doneBy], ["agent", "N-1"]);
  await board.sweep();
  await board.tick();
  await board.answers(board.verifiers()[0].id, { kind: "passed", evidence: "the ticket records two clean recordings" });
  assert.equal(board.checks()["A-1#1"].state, "passed");
});

test("HEY-470: the states are read in one call at most every five minutes, and never when nothing waits", async () => {
  const idle = world([check("R-1#1")]);
  await idle.sweep();
  assert.equal(idle.reads.length, 0);
  const board = world([planned("A-1#1"), planned("B-1#1", "Other work")], { states: new Map() });
  await board.sweep();
  for (const [at, { id }] of board.quick().entries()) board.endWithKeys(id, [`N-${at}`]);
  await board.sweep();
  board.clock.at += 5 * 60_000 - 1;
  await board.sweep();
  assert.deepEqual(board.reads.map((keys) => keys.toSorted((a, b) => a.localeCompare(b))), [["N-0", "N-1"]]);
  board.clock.at += 1;
  await board.sweep();
  assert.equal(board.reads.length, 2);
});

test("HEY-470: a retried request is followed to the tickets its retry filed", async () => {
  const board = world([planned("A-1#1")]);
  await board.sweep();
  const [first] = board.quick();
  board.endWithKeys(first.id, [], "the agent stopped");
  const retry = { id: `${first.id}-retry`, request: first.request, mode: "quick" as const, placement: "auto" as const, form: {}, model: "sonnet", effort: "medium", retryOf: { id: first.id, failure: "the agent stopped" } };
  board.store.set(queueWriter(board.store.get(), retry, START));
  board.endWithKeys(`${first.id}-retry`, ["N-1"]);
  await board.sweep();
  assert.deepEqual(board.checks()["A-1#1"].work?.tickets, ["N-1"]);
});

test("HEY-470: a dismissed request with no ticket is filed again, and a failed one still listed is not", async () => {
  const board = world([planned("A-1#1")]);
  await board.sweep();
  const [first] = board.quick();
  board.endWithKeys(first.id, [], "it could not decide");
  board.clock.at += 1;
  await board.sweep();
  assert.equal(board.quick().filter((one) => one.retryOf === undefined).length, 1, "left alone while listed");
  for (const run of board.quick()) dismiss(board.store, run.id);
  board.clock.at += 1;
  await board.sweep();
  assert.equal(board.quick().length, 1);
  assert.notEqual(board.checks()["A-1#1"].work?.request, first.id);
});

/** Ends the run `id` in `store` as failed and takes it off the queue. */
function dismiss(store: QueueStore, id: string): void {
  const ended = writerEnded(store.get(), id, { ended: { tickets: [], failure: "gone" }, now: START });
  store.set(dismissWriter(ended, id));
}

test("HEY-470: with no ticket writer nothing is filed; with no way to queue the ticket is filed and left in the backlog", async () => {
  const none = world([planned("A-1#1")], { writer: false });
  await none.sweep();
  assert.equal(none.quick().length, 0);
  assert.equal(none.checks()["A-1#1"].work?.request, undefined);
  const backlog = world([planned("A-1#1")], { queueWritten: "none" });
  await backlog.sweep();
  assert.equal(backlog.quick()[0].queueAfter, undefined);
  assert.equal(backlog.checks()["A-1#1"].work?.request, backlog.quick()[0].id);
});

test("HEY-470: a verifier run is told the titles of the work open checks wait on", async () => {
  const board = world([planned("A-1#1"), check("R-1#1")]);
  await board.sweep();
  await board.tick();
  const directory = writerDirectory(board.settings, board.verifiers()[0].id);
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.match(brief, /- Record the start page twice\n/);
});

const RETRY_FIELDS = { mode: "quick" as const, placement: "auto" as const, form: {}, model: "sonnet", effort: "medium" };

test("HEY-470: a request asked again under a new id is followed, and dismissing the old run files nothing", async () => {
  const board = world([planned("A-1#1")]);
  await board.sweep();
  const [first] = board.quick();
  board.endWithKeys(first.id, [], "the agent stopped");
  board.store.set(queueWriter(board.store.get(), { ...RETRY_FIELDS, id: "asked-again", request: first.request }, START));
  await board.sweep();
  assert.equal(board.checks()["A-1#1"].work?.request, "asked-again");
  dismiss(board.store, first.id);
  await board.sweep();
  assert.deepEqual(board.quick().map(({ id }) => id), ["asked-again"]);
  board.endWithKeys("asked-again", ["N-1"]);
  await board.sweep();
  assert.deepEqual(board.checks()["A-1#1"].work?.tickets, ["N-1"]);
});

test("HEY-470: the tickets are on the check as the request ends, so a run dismissed before the next sweep files nothing", async () => {
  const board = world([planned("A-1#1")], { queueWritten: "none" });
  await board.sweep();
  await board.tick();
  const [request] = board.quick();
  writeFileSync(join(writerDirectory(board.settings, request.id), CREATED_FILE), `${JSON.stringify({ identifier: "NBF-7" })}\n`);
  await board.answers(request.id, { kind: "created", created: ["NBF-7"] });
  assert.deepEqual(board.checks()["A-1#1"].work?.tickets, ["NBF-7"]);
});

/** Holds what the board logs until `restore` is called. */
function heardOnStderr(): Heard {
  const said: string[] = [];
  const write = process.stderr.write;
  process.stderr.write = ((line: string) => { said.push(line); return true; }) as typeof process.stderr.write;
  return { said, restore: () => { process.stderr.write = write; } };
}

test("HEY-470: a request that filed nothing, and a ticket filed and not queued, are each said once", async () => {
  const { said, restore } = heardOnStderr();
  const failed = world([planned("A-1#1")]);
  await failed.sweep();
  failed.endWithKeys(failed.quick()[0].id, [], "it could not decide");
  await failed.sweep();
  await failed.sweep();
  assert.equal(said.filter((line) => line.includes("filed no ticket (it could not decide)")).length, 1, said.join("\n"));
  const unqueued = world([planned("B-1#1")]);
  await unqueued.sweep();
  const { id } = unqueued.quick()[0];
  unqueued.store.set(writerEnded(unqueued.store.get(), id, { ended: { tickets: [{ key: "N-2", url: null, inPick: null }], afterWriting: { notQueued: "the queue is full" } }, now: START }));
  await unqueued.sweep();
  await unqueued.sweep();
  assert.equal(said.filter((line) => line.includes("not queued, so queue it: the queue is full")).length, 1, said.join("\n"));
  restore();
});

test("HEY-470: a retry run that ends records its tickets on the check, and a request that ends with none records nothing", async () => {
  const board = world([planned("A-1#1")], { queueWritten: "none" });
  await board.sweep();
  await board.tick();
  const [first] = board.quick();
  await board.answers(first.id, { kind: "needs-human", reason: "it could not decide" });
  assert.equal(board.checks()["A-1#1"].work?.tickets, undefined);
  await board.tick();
  const retry = present(board.quick().find(({ id }) => id !== first.id), "the quick run retrying the first request");
  assert.equal(retry.retryOf?.id, first.id);
  writeFileSync(join(writerDirectory(board.settings, retry.id), CREATED_FILE), `${JSON.stringify({ identifier: "NBF-8" })}\n`);
  await board.answers(retry.id, { kind: "created", created: ["NBF-8"] });
  assert.deepEqual(board.checks()["A-1#1"].work?.tickets, ["NBF-8"]);
});

test("HEY-470: a request still running, or whose ticket was queued, is not said to be stuck", async () => {
  const { said, restore } = heardOnStderr();
  const board = world([planned("A-1#1")]);
  await board.sweep();
  await board.sweep();
  const { id } = board.quick()[0];
  board.store.set(writerEnded(board.store.get(), id, { ended: { tickets: [{ key: "N-3", url: null, inPick: null }], afterWriting: { queued: 1 } }, now: START }));
  await board.sweep();
  restore();
  assert.deepEqual(said.filter((line) => line.includes("After-merge check needs")), []);
});

test("HEY-470: what stops a work ticket being asked for, or followed, is said once and changes nothing", async () => {
  const { said, restore } = heardOnStderr();
  const unwritten = world([planned("A-1#1")], { writer: false });
  await unwritten.sweep();
  await unwritten.sweep();
  const blind = world([planned("B-1#1")]);
  await blind.sweep();
  blind.endWithKeys(blind.quick()[0].id, ["N-4"]);
  delete blind.source.stateTypes;
  await blind.sweep();
  await blind.sweep();
  restore();
  assert.equal(said.filter((line) => line.includes("A-1#1: its After-merge line needs work, and this machine names no tickets.writer")).length, 1, said.join(""));
  assert.equal(said.filter((line) => line.includes("this tracker cannot say where a ticket stands")).length, 1, said.join(""));
  assert.equal(blind.checks()["B-1#1"].state, "open");
});

test("HEY-470: no work ticket is asked for while every writer place a person does not keep is taken", async () => {
  const board = world([planned("A-1#1")]);
  for (let place = 0; place < MAX_WRITER_RUNS - PLACES_KEPT_FOR_PEOPLE; place += 1) board.store.set(queueWriter(board.store.get(), { ...RETRY_FIELDS, id: `busy-${place}`, request: `other work ${place}` }, START));
  await board.sweep();
  assert.equal(board.checks()["A-1#1"].work?.request, undefined);
});

test("HEY-470: a verifier's other verdicts that close nothing still park the check, or set when it is read again", async () => {
  const board = await verdictOn({ kind: "cannot-run-here", needs: "chairman-mac", evidence: "this host has no Mac" });
  const parked = board.checks()["A-1#1"];
  assert.deepEqual([parked.state, parked.needs?.capability, parked.needs?.why], ["open", "chairman-mac", "this host has no Mac"]);
  await board.sweep();
  const [request] = board.quick();
  assert.ok(request.request.includes("chairman-mac"), request.request);
  assert.equal(board.checks()["A-1#1"].needs?.request, request.id);
  const again = await verdictOn({ kind: "read-again", readAgainAt: new Date(START + 48 * HOUR).toISOString(), evidence: "3 of 7 days" });
  const later = again.checks()["A-1#1"];
  assert.deepEqual([later.state, later.dueAt], ["open", START + 48 * HOUR]);
});

const NOTHING = { kind: "nothing-to-file", reason: "the recording\nis in NBF-1" };

test("HEY-555: a work request with nothing to file sends its check back to a verifier run, which is given the reason", async () => {
  const board = world([planned("A-1#1")]);
  await board.sweep();
  await board.tick();
  await board.answers(board.quick()[0].id, NOTHING);
  assert.deepEqual([board.checks()["A-1#1"].runner, board.checks()["A-1#1"].work?.nothingToFile], ["agent", NOTHING.reason]);
  await board.sweep();
  await board.tick();
  const brief = briefOf(board, board.verifiers()[0].id);
  assert.match(brief, /there was nothing to file: the recording is in NBF-1\n/);
  assert.doesNotMatch(brief, /Work other checks already wait on/);
  assert.equal(board.quick().length, 1, "no second request for the work");
});

test("HEY-555: a request the board stopped before recording is read by the sweep, and is not said to be stuck", async () => {
  const { said, restore } = heardOnStderr();
  const board = world([planned("A-1#1")]);
  await board.sweep();
  const { id } = board.quick()[0];
  board.endWithKeys(id, []);
  board.store.set({ ...board.store.get(), writers: board.writers().map((run) => (run.id === id ? { ...run, nothingToFile: { reason: "done already", tickets: ["N-7"] } } : run)) });
  await board.sweep();
  restore();
  assert.deepEqual(board.checks()["A-1#1"].work?.tickets, ["N-7"]);
  assert.deepEqual(said.filter((line) => line.includes("filed no ticket")), []);
});

/** The brief the run `id` of `board` was given. */
function briefOf(board: ReturnType<typeof world>, id: string): string {
  const directory = writerDirectory(board.settings, id);
  return readFileSync(join(directory, "brief.md"), "utf8");
}

const LACKS = { kind: "cannot-run-here", needs: "chairman-mac", evidence: "this host has no Mac" };

test("HEY-555: a capability request with nothing to file sends its check back to a verifier run once, which is told why, and the same lack then closes it failed", async () => {
  const board = await verdictOn(LACKS);
  await board.sweep();
  await board.tick();
  await board.answers(board.quick()[0].id, NOTHING);
  const returned = board.checks()["A-1#1"];
  assert.deepEqual([returned.needs, returned.declinedNeed], [undefined, { capability: "chairman-mac", reason: NOTHING.reason }]);
  await board.sweep();
  await board.tick();
  const second = present(board.verifiers().find(({ phase }) => phase !== "finished"), "the second verifier run");
  assert.match(briefOf(board, second.id), /lacks `chairman-mac`, and there was nothing to file for it: the recording is in NBF-1\n/);
  await board.answers(second.id, LACKS);
  await board.sweep();
  const closed = board.checks()["A-1#1"];
  assert.equal(closed.state, "failed");
  assert.match(closed.result ?? "", /for want of chairman-mac.*nothing to file: the recording is in NBF-1$/);
  assert.equal(typeof closed.closedAt, "number");
  assert.equal(board.quick().filter(({ request }) => request.startsWith("Runner needed")).length, 1, "the lack is not asked for again");
});

test("HEY-555: a capability request with nothing to file that names a ticket leaves its check parked on it", async () => {
  const board = await verdictOn(LACKS);
  await board.sweep();
  await board.tick();
  const [request] = board.quick();
  board.source.read = async (key) => ({ key }) as never;
  await board.answers(request.id, { ...NOTHING, tickets: ["N-1"] });
  assert.deepEqual([board.checks()["A-1#1"].needs?.request, board.checks()["A-1#1"].declinedNeed], [request.id, undefined]);
});
