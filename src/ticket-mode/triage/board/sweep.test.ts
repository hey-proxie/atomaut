/**
 * HEY-675: the board starts a triage run by itself when one is due, and only records it.
 */
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import { present } from "../../../lib/present.ts";
import { finding, findingsBoard, idOf, NOW } from "../../board-filing/into-ticket/findings-board.test.support.ts";
import { QueueDatabase } from "../../queue-store/database.ts";
import { emptyQueue } from "../../queue-store/queue.ts";
import { recordTriage, triageRecord } from "../../queue-store/triage-runs.ts";
import { fakeSeams, MERGED_PULL, REPOSITORY, verdictOf } from "../triage.test.support.ts";
import { TRIAGE_DEFAULTS } from "./setting.ts";
import type { Swept, SweptOver } from "./sweep.test.types.ts";
import { triageSweep } from "./sweep.ts";
import type { TriageSweepDependencies } from "./sweep.types.ts";

const HOUR = 60 * 60 * 1000;
const SETTINGS = { ...TRIAGE_DEFAULTS, enabled: true, goal: "Be right." };
const TITLES = ["The retry loop never ends", "Dashboards miss a panel"];
const [FIRST, SECOND] = [idOf("A11-1", TITLES[0]), idOf("A11-2", TITLES[1])];
const ANSWERS = [verdictOf(FIRST, { verdict: "fixed", proof: { pull: MERGED_PULL } }), verdictOf(SECOND)];
const GROUP = { title: "Dashboards show every panel", cause: "A panel is not listed.", repository: "acme/app", ids: [SECOND], servesGoal: true };

const byText = (one: unknown, other: unknown): number => compareCodeUnits(JSON.stringify(one), JSON.stringify(other));

const recordOf = (read: Swept["record"]) => present(read(), "the triage record");

/**
 * A board that holds two findings, and the sweep over it with every outside thing faked.
 * @param over what differs from a due run
 * @param over.settings the triage settings
 * @param over.fakes what the faked sessions answer
 * @param over.changed the dependencies put in place of the fakes
 * @param over.hasNoDatabase whether the board has no `board.db`
 */
function swept({ settings = SETTINGS, fakes = {}, changed = {}, hasNoDatabase = false }: SweptOver = {}): Swept {
  const board = findingsBoard();
  mkdirSync(join(board.stateDir, "tickets"), { recursive: true });
  if (!hasNoDatabase) QueueDatabase.make(join(board.stateDir, "tickets", "board.db"), emptyQueue(2), () => {}).close();
  for (const [index, title] of TITLES.entries()) board.found(`A11-${index + 1}`, finding(title, { severity: "defect" }));
  const faked = fakeSeams({ verdicts: ANSWERS, groups: [GROUP], ...fakes });
  const lines: string[] = [];
  const clock = { now: NOW };
  const dependencies: TriageSweepDependencies = {
    settings: () => settings, stateDir: board.stateDir, queue: () => ({ ...emptyQueue(2), paused: false }), held: () => false, load: () => ({ load: 0, cores: 8 }), now: () => clock.now,
    log: (line) => { lines.push(line); }, code: async () => ({ repositories: [REPOSITORY], merged: [], failures: [] }), openTickets: async () => [], seams: () => faked.seams, evidence: { pullCommit: async () => "", readTicket: async () => null },
    post: async () => { throw new Error("nothing is acted on with act off"); }, queueTicket: async () => "nothing is queued with act off", room: () => null, ...changed,
  };
  return { board, lines, clock, asked: faked.asked, dependencies, sweep: triageSweep(dependencies), record: () => triageRecord({ stateDir: board.stateDir }) };
}

test("a due run judges the held notes and records what it would do, and changes nothing", async () => {
  const { board, lines, asked, sweep, record } = swept();
  const held = board.listed();
  await sweep();
  const { lastRun, verdicts } = recordOf(record);
  assert.equal(lastRun?.state, "done");
  assert.equal(lastRun?.due, "2 places are idle and 2 notes are unjudged");
  assert.deepEqual(lastRun?.found, { groups: [GROUP], refusedGroups: 0, closing: [FIRST], left: 0, unjudged: [], failures: [], usd: 1.5, readerTokens: 100 });
  assert.deepEqual(verdicts.map(({ id, members, verdict }) => [id, members, verdict.verdict]).toSorted(byText), [[FIRST, [FIRST], "fixed"], [SECOND, [SECOND], "file"]].toSorted(byText));
  assert.match(verdicts.find(({ id }) => id === SECOND)?.text[0].description ?? "", /end of Dashboards miss a panel$/);
  assert.deepEqual(board.listed(), held, "every note is still held");
  assert.equal(board.ticketsFiled(), 0, "no ticket was filed");
  assert.deepEqual(lines, ["triage: started over 2 notes: 2 places are idle and 2 notes are unjudged",
    "triage: run ended (done): would file 1 tickets and close 1 notes, 0 left held, $1.50, second reader 100 tokens; nothing was changed"]);
  assert.equal(asked.judged.length, 1);
});

test("judged notes start no further run", async () => {
  const { clock, asked, sweep } = swept();
  await sweep();
  clock.now += 100 * HOUR;
  await sweep();
  assert.equal(asked.judged.length, 1);
});

test("no goal, no run: nothing is asked or recorded, and it is said once", async () => {
  const { lines, asked, sweep, record } = swept({ settings: { ...SETTINGS, goal: "" } });
  await sweep();
  await sweep();
  assert.deepEqual([asked.laidOut, asked.judged, recordOf(record).lastRun], [[], [], null]);
  assert.deepEqual(lines, ["triage: on, but no goal is stated (tickets.triage.goal), so no run starts"]);
});

test("off, absent, held back or with no database, no run starts", async () => {
  const cases = [swept({ settings: { ...SETTINGS, enabled: false } }), swept({ changed: { settings: () => undefined } }), swept({ changed: { held: () => true } }), swept({ hasNoDatabase: true })];
  for (const { sweep, asked, lines } of cases) {
    await sweep();
    assert.deepEqual([asked.laidOut, lines], [[], []]);
  }
});

test("the next run waits the least time between starts, which a restarted board keeps", async () => {
  const { board, clock, asked, sweep, dependencies } = swept();
  await sweep();
  board.found("A11-3", finding("The export forgets a column", { severity: "defect" }));
  clock.now += 4 * HOUR - 1;
  await triageSweep(dependencies)();
  assert.equal(asked.judged.length, 1);
  clock.now += 1;
  await triageSweep(dependencies)();
  assert.equal(asked.judged.length, 2);
});

test("one run at a time: a turn asked while a run is under way starts none", async () => {
  const { asked, sweep } = swept();
  await Promise.all([sweep(), sweep()]);
  assert.equal(asked.judged.length, 1);
});

test("a second reader that cannot run leaves the note to the next run, which it does not start by itself", async () => {
  const { board, clock, asked, sweep } = swept({ fakes: { secondRead: async () => { throw new Error("codex is not there"); } } });
  await sweep();
  clock.now += 5 * HOUR;
  await sweep();
  assert.equal(asked.judged.length, 1, "nothing new to judge");
  board.found("A11-3", finding("The export forgets a column", { severity: "defect" }));
  await sweep();
  assert.match(asked.judged[1] ?? "", /notes-1\.json/);
  assert.equal(asked.judged.length, 2);
});

test("starts held back midway: no further session or second read is asked, the run is stopped, and the checked verdicts are kept", async () => {
  let isHeld = false;
  const judged = JSON.stringify(ANSWERS);
  const { asked, sweep, record, lines } = swept({ changed: { held: () => isHeld }, fakes: { judge: async () => { isHeld = true; return { text: judged, usd: 1 }; } } });
  await sweep();
  const { lastRun, verdicts } = recordOf(record);
  assert.equal(lastRun?.state, "stopped");
  assert.deepEqual([asked.read, asked.grouped], [[], []]);
  assert.deepEqual([present(lastRun?.found, "what the run found").closing, present(lastRun?.found, "what the run found").groups], [[], []]);
  assert.equal(verdicts.length, 2);
  assert.match(lines.at(-1) ?? "", /^triage: run ended \(stopped\)/);
});

test("starts held back before the first session: nothing is asked and the run is recorded as stopped", async () => {
  let reads = 0;
  const { asked, sweep, record } = swept({ changed: { held: () => reads++ > 0 } });
  await sweep();
  assert.equal(recordOf(record).lastRun?.state, "stopped");
  assert.deepEqual([asked.judged, asked.removed.length], [[], 1]);
});

test("a run the board ended under is recorded as interrupted at the next start", async () => {
  const { sweep, record, lines, board } = swept({ settings: { ...SETTINGS, enabled: false } });
  recordTriage({ stateDir: board.stateDir }, { at: NOW - HOUR, state: "running", due: "20 notes are unjudged", notes: 20 });
  await sweep();
  assert.deepEqual([recordOf(record).lastRun?.state, recordOf(record).lastRun?.endedAt], ["interrupted", NOW]);
  assert.deepEqual(lines, ["triage: 1 run the board ended under is recorded as interrupted; it changed nothing"]);
});

test("a tracker that cannot be asked fails the run before any session", async () => {
  const { asked, sweep, record, lines } = swept({ changed: { openTickets: async () => { throw new Error("the tracker is down"); } } });
  await sweep();
  assert.deepEqual([recordOf(record).lastRun?.state, recordOf(record).lastRun?.reason, asked.judged], ["failed", "the tracker is down", []]);
  assert.equal(lines.at(-1), "triage: run failed: the tracker is down level=error");
});

test("a note whose text cannot be read is not judged, is kept as unsure for the owner, and starts no further run", async () => {
  const { board, clock, asked, sweep, record } = swept();
  rmSync(join(board.stateDir, "tickets", "A11-1"), { recursive: true });
  rmSync(join(board.stateDir, "tickets", "A11-2"), { recursive: true });
  await sweep();
  assert.deepEqual(recordOf(record).verdicts.map(({ verdict }) => verdict.verdict), ["unsure", "unsure"]);
  assert.match(recordOf(record).verdicts[0].verdict.refused ?? "", /its text could not be read: .*is gone or no longer holds it/);
  assert.equal(recordOf(record).lastRun?.found?.left, 2);
  clock.now += 100 * HOUR;
  await sweep();
  assert.deepEqual([asked.judged, asked.laidOut], [[], []]);
});

test("the verdict of a note that left the held list is dropped", async () => {
  const { board, sweep, record, clock } = swept();
  await sweep();
  board.dismiss(FIRST);
  clock.now += HOUR;
  await sweep();
  assert.deepEqual(recordOf(record).verdicts.map(({ id }) => id), [SECOND]);
});

test("a paused board starts no run", async () => {
  const { sweep, asked, record } = swept({ changed: { queue: () => emptyQueue(2) } });
  await sweep();
  assert.deepEqual([asked.judged, recordOf(record).lastRun], [[], null]);
});

test("a board none of whose clones can be read fails the run before any session", async () => {
  const { sweep, asked, record } = swept({ changed: { code: async () => ({ repositories: [], merged: [], failures: ["app: its code could not be read: no remote"] }) } });
  await sweep();
  assert.deepEqual([recordOf(record).lastRun?.reason, asked.judged], ["no clone of the board could be read: app: its code could not be read: no remote", []]);
});

test("a run that spent money and judged no note is followed by none for a day", async () => {
  const { board, clock, sweep, record } = swept({ fakes: { judge: async () => ({ text: "no list", usd: 1 }) } });
  await sweep();
  board.found("A11-3", finding("The export forgets a column", { severity: "defect" }));
  clock.now += 24 * HOUR - 1;
  await sweep();
  assert.equal(recordOf(record).lastRun?.at, NOW);
  clock.now += 1;
  await sweep();
  assert.equal(recordOf(record).lastRun?.at, NOW + 24 * HOUR);
});

test("a proof the code host could not be asked about goes with the next run that has something new", async () => {
  const { board, clock, asked, sweep, record } = swept({ fakes: { readPullMerge: async () => null } });
  await sweep();
  assert.match(recordOf(record).verdicts.find(({ id }) => id === FIRST)?.verdict.refused ?? "", /the code host could not be asked about/);
  clock.now += 100 * HOUR;
  await sweep();
  assert.equal(asked.judged.length, 1, "it starts no run by itself");
  board.found("A11-3", finding("The export forgets a column", { severity: "defect" }));
  await sweep();
  assert.equal(recordOf(record).lastRun?.notes, 2);
});

test("a proof whose check threw also goes with the next run that has something new", async () => {
  const { board, clock, sweep, record } = swept({ fakes: { readPullMerge: async () => { throw new Error("502"); } } });
  await sweep();
  clock.now += 5 * HOUR;
  board.found("A11-3", finding("The export forgets a column", { severity: "defect" }));
  await sweep();
  assert.equal(recordOf(record).lastRun?.notes, 2);
});
