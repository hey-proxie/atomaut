/** HEY-306: the card of a run whose command waits for a lease says what it waits for, and that it has not started */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { runStatus } from "../board-view/pull-status-and-notes/status-and-holds.ts";
import { reasonOf } from "../board-view/run-reason.ts";
import type { ViewEntry } from "../board-view/view-types-and-filters.ts";
import type { WaitingAsk } from "../jobserver/index.types.ts";
import type { Entry, Queue, WorkingNote } from "../queue/queue-entries-and-outcomes.ts";
import { budgetCard } from "./card.ts";

const MINUTE = 60_000;
const UNIT = "agent-org-run-A11_865";
const PARKED: WorkingNote = { reason: "still doing the two re-reads", at: 0, waiting: true };

const ask = (over: Partial<WaitingAsk> = {}): WaitingAsk => ({ name: "replay", unit: UNIT, jobs: 6, freeJobs: 4, since: 0, waitedMs: 30 * MINUTE, reason: "waits for CPU: asks for 6 jobs, 4 free", ...over });

const running = (working?: WorkingNote): Entry =>
  ({ ticket: { key: "A11-865" }, phase: "running", ...(working !== undefined && { working }) }) as Entry;

const queueOf = (...entries: Entry[]): Queue => ({ entries }) as unknown as Queue;

/** Assert that the card of `note` says `added` from 10 minutes, and is left as it is before. */
function assertAdded(note: WorkingNote, added: string): void {
  const said = card(running(note), held(12)).laid.working;
  const words = [said?.reason, said?.waitText, said?.waitingOn].join("\n");
  assert.ok(words.includes(added), words);
  assert.equal(card(running(note), held(9)).laid.working, note);
}

/** The card's line and status of `entry` once the `waits` are laid over it. */
function card(entry: Entry, ...waits: WaitingAsk[]) {
  const [laid] = budgetCard(() => waits)(queueOf(entry)).entries as unknown as ViewEntry[];
  return { line: reasonOf(laid, 30 * MINUTE).line?.replace(/, until \d\d:\d\d$/, "") ?? null, status: runStatus(laid), laid: laid };
}

test("HEY-306: a run parked on background work says what its command waits for, and stays Waiting", () => {
  const { line, status } = card(running(PARKED), ask());
  assert.deepEqual([line, status], ["Waiting for 6 jobs, 4 free, for 30 min: replay has not started", "waiting"]);
  const { laid } = card(running({ ...PARKED, until: new Date(2026, 0, 1, 16, 30).getTime() }), ask());
  assert.match(present(reasonOf(laid).line, "the reason line of the laid card"), /has not started, until 16:30$/);
});

test("HEY-306: a card says the fewer jobs that would do, or the reason when the command waits for something else", () => {
  assert.equal(card(running(PARKED), ask({ least: 3, freeJobs: 2, waitedMs: 4 * MINUTE })).line, "Waiting for 6 jobs (3 would do), 2 free, for 4 min: replay has not started");
  const memory = ask({ freeJobs: undefined, waitedMs: 4 * MINUTE, reason: "waits for memory: needs about 2.0 GB, 1.0 GB free" });
  assert.equal(card(running(PARKED), memory).line, "Waits for memory: needs about 2.0 GB, 1.0 GB free, for 4 min: replay has not started");
});

test("HEY-306: a run whose worker is at work shows the same line and stays In progress", () => {
  const { line, status } = card(running(), ask());
  assert.deepEqual([line, status], ["Waiting for 6 jobs, 4 free, for 30 min: replay has not started", "working"]);
});

test("HEY-306: with several commands of one run waiting, the line is for the first and counts the rest", () => {
  assert.equal(card(running(PARKED), ask(), ask({ name: "suite" })).line, "Waiting for 6 jobs, 4 free, for 30 min: replay has not started; 1 more waits");
});

test("HEY-306: every ticket of a batch shows its run's line", () => {
  const cardLine = present(card({ ...running(PARKED), batch: "b1" } as Entry, ask({ unit: "agent-org-run-b1" })).line, "the card line of the batched ticket");
  assert.match(cardLine, /replay has not started/);
});

test("HEY-306: a declared wait, a stalled note and a note that is not waiting are left as they are, as is a run that is not running", () => {
  const notes: WorkingNote[] = [{ ...PARKED, waits: [] }, { ...PARKED, stalled: true }, { reason: "reading the code", at: 0 }];
  for (const note of notes) {
    const queue = queueOf(running(note));
    assert.equal(budgetCard(() => [ask()])(queue).entries[0], queue.entries[0]);
  }
  const queued = queueOf({ ...running(), phase: "queued" } as Entry);
  assert.equal(budgetCard(() => [ask()])(queued).entries[0], queued.entries[0]);
});

test("HEY-306: with nobody waiting the very same queue is answered, and an unchanged wait answers the last one again", () => {
  const queue = queueOf(running(PARKED));
  assert.equal(budgetCard(undefined)(queue), queue);
  assert.equal(budgetCard(() => [])(queue), queue);
  let waits = [ask()];
  const lay = budgetCard(() => waits);
  const first = lay(queue);
  waits = [ask({ waitedMs: 30 * MINUTE + 1000 })];
  assert.equal(lay(queue), first);
  waits = [ask({ waitedMs: 31 * MINUTE })];
  assert.notEqual(lay(queue), first);
});

const HOLDER = { name: "eval-calibrate", label: "HEY-654", jobs: 13, cores: 16 };
const held = (minutes: number, over: Partial<WaitingAsk> = {}): WaitingAsk => ask({ holder: HOLDER, waitedMs: minutes * MINUTE, ...over });

test("HEY-655: the card names the run that holds the places from 10 minutes, not before", () => {
  const before = held(10, { waitedMs: 10 * MINUTE - 1000 });
  assert.equal(card(running(PARKED), before).line, "Waiting for 6 jobs, 4 free, for 9 min: replay has not started");
  assert.equal(card(running(PARKED), held(10)).line, "Waiting for 6 jobs, 4 free, for 10 min: replay has not started; eval-calibrate (HEY-654) holds 13 of 16 cores");
  assert.equal(card(running(), held(10), ask({ name: "suite" })).line, "Waiting for 6 jobs, 4 free, for 10 min: replay has not started; eval-calibrate (HEY-654) holds 13 of 16 cores; 1 more waits");
});

test("HEY-655: a card with words of its own keeps them, and adds the holder after them from 10 minutes", () => {
  const added = "; replay has waited 12 min for cores: eval-calibrate (HEY-654) holds 13 of 16";
  const notes: WorkingNote[] = [{ ...PARKED, waits: [], waitText: "Waiting on fleet job 1" }, { ...PARKED, stalled: true }, { reason: "reading the code", at: 0 }, { ...PARKED, waits: [] }, { ...PARKED, waits: [], waitingOn: "a run" }];
  for (const note of notes) assertAdded(note, added);
  assert.equal(card(running({ ...PARKED, waits: [], waitText: "Waiting on fleet job 1" }), held(12)).line, `Waiting on fleet job 1${added}`);
  assert.equal(card(running({ reason: "reading the code", at: 0 }), held(12)).line, `reading the code${added}`);
  assert.equal(card(running({ ...PARKED, waits: [], waitingOn: "a run" }), held(12)).laid.working?.waitingOn, `a run${added}`);
  assert.equal(card(running({ ...PARKED, waits: [] }), held(12)).laid.working?.reason, `${PARKED.reason}${added}`);
  assert.equal(card(running({ ...PARKED, stalled: true, waitText: "old" }), held(12)).laid.working?.reason, `${PARKED.reason}${added}`);
});
