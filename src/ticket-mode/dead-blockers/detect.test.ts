/** HEY-263: which tickets the walk finds nobody working on: a chain, a loop, and every way a blocker is alive. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent } from "../queue/run-log.ts";
import { walkWaits } from "./detect.ts";
import type { NoItemCase, StartCase, TicketFacts, Walk } from "./detect.types.ts";
import { blocker, finishedAs, LABEL, queueOf, runOf, T0, ticketOf, waiting } from "./fixtures.test.support.ts";

const PULL = "https://github.com/o/r/pull/1";

const facts = (over: Partial<TicketFacts> = {}): TicketFacts => ({ ticket: ticketOf("B-1"), blockers: [], pulls: {}, heldBy: null, ...over });

const walk = (entries: Entry[], offBoard: Record<string, TicketFacts> = {}, label: string | null = LABEL): Walk =>
  walkWaits({ queue: queueOf(...entries), facts: new Map(Object.entries(offBoard)), label });

const summary = (found: Walk) => found.roots.map(({ key, held }) => [key, held.map(({ key: each, through }) => (through === null ? each : `${each} through ${through}`))]);

test("HEY-263: a chain through a queued ticket gives one root, naming every ticket it holds", () => {
  const found = walk([waiting("A-1", "A-2"), waiting("A-2", "A-3")], { "A-3": facts({ ticket: ticketOf("A-3") }) });
  assert.deepEqual(summary(found), [["A-3", ["A-1 through A-2", "A-2"]]]);
  assert.equal(found.roots[0].reason, "A-1 (through A-2) and A-2 wait on A-3, which nobody is working on: it is Backlog with no run on the board");
  assert.equal(found.roots[0].act, 'queue(keys: ["A-3"]) starts it; or unlink(key: "A-3", other: "A-2", kind: "blocks", reason: "<why>", confirm: true) removes the wait; or set_state(key: "A-3", state: "<Done or Canceled>", reason: "<why>", confirm: true) closes it');
});

test("HEY-263: a chain through an off-board ticket the board will queue ends on the ticket that one waits on", () => {
  const found = walk([waiting("A-1", "A-2")], { "A-2": facts({ ticket: ticketOf("A-2"), blockers: [blocker("A-3")] }), "A-3": facts({ ticket: ticketOf("A-3") }) });
  assert.deepEqual(summary(found), [["A-3", ["A-1 through A-2"]]]);
});

test("HEY-263: an off-board ticket the board will not queue is the root itself: no label, do not queue, or left to a person", () => {
  const a2Facts = (ticket = ticketOf("A-2")) => facts({ ticket, blockers: [blocker("A-3")] });
  const a3Facts = () => facts({ ticket: ticketOf("A-3") });
  const offBoard = (ticket?: ReturnType<typeof ticketOf>) => ({ "A-2": a2Facts(ticket), "A-3": a3Facts() });
  const alone = walk([waiting("A-1", "A-2")], offBoard(), null);
  assert.deepEqual(summary(alone), [["A-2", ["A-1"]]]);
  const parked = ticketOf("A-2", { labels: [{ name: LABEL, group: null }, { name: "do not queue", group: null }] });
  const asParked = walk([waiting("A-1", "A-2")], offBoard(parked));
  assert.deepEqual(summary(asParked), [["A-2", ["A-1"]]]);
  const queued = logEvent(queueOf(waiting("A-1", "A-2")), "A-2", { at: T0, body: { kind: "queued", model: "m", effort: "e", planFirst: false } });
  const queue = logEvent(queued, "A-2", { at: T0 + 1, body: { kind: "removed" } });
  const offBoardFacts = new Map(Object.entries(offBoard()));
  const removed = walkWaits({ queue, facts: offBoardFacts, label: LABEL });
  assert.deepEqual(summary(removed), [["A-2", ["A-1"]]]);
});

test("HEY-263: a parent is followed into its open sub-issues, which nothing can unlink from it", () => {
  const found = walk([waiting("A-1", "A-2")], { "A-2": facts({ ticket: ticketOf("A-2", { children: ["A-4"] }) }), "A-4": facts({ ticket: ticketOf("A-4") }) });
  assert.deepEqual(summary(found), [["A-4", ["A-1 through A-2"]]]);
  assert.doesNotMatch(found.roots[0].act, /unlink/);
});

test("HEY-263: a loop on the board is one root under its smallest key, and the walk ends", () => {
  const found = walk([waiting("A-2", "A-1"), waiting("A-1", "A-2"), waiting("A-9", "A-2")]);
  assert.deepEqual(summary(found), [["A-1", ["A-1", "A-2", "A-9"]]]);
  assert.equal(found.roots[0].reason, "A-1, A-2 and A-9 wait on a loop, which nothing ends: A-1 → A-2 → A-1 (each waits on the next)");
  assert.equal(found.roots[0].act, 'unlink(key: "A-2", other: "A-1", kind: "blocks", reason: "<why>", confirm: true) breaks the loop');
});

test("HEY-263: a loop through an off-board ticket is one root", () => {
  const found = walk([waiting("A-1", "A-2")], { "A-2": facts({ ticket: ticketOf("A-2"), blockers: [blocker("A-1")] }) });
  assert.deepEqual(summary(found), [["A-1", ["A-1"]]]);
  assert.match(found.roots[0].reason, /A-1 → A-2 → A-1/);
});

test("HEY-263: a ticket blocked by a dead ticket and a live one is held by the dead one", () => {
  const found = walk([waiting("A-1", "A-2", "A-3"), runOf("A-2", "running")], { "A-3": facts({ ticket: ticketOf("A-3") }) });
  assert.deepEqual(summary(found), [["A-3", ["A-1"]]]);
});

/** Every way a blocker is alive or not judged, as the runs beside the waiter and what the tracker said of B-1. */
const NO_ITEM: Readonly<Record<string, NoItemCase>> = {
  "queued and free": { runs: [runOf("B-1", "queued")] },
  starting: { runs: [runOf("B-1", "starting")] },
  running: { runs: [runOf("B-1", "running")] },
  "finished, in review": { runs: [finishedAs("B-1", { kind: "ready-pr", prs: [{ repo: "o/r", url: PULL }] }, { pullStates: { [PULL]: "open" } })] },
  "finished, between passes of a repeating step": { runs: [finishedAs("B-1", { kind: "ready-pr", prs: [{ repo: "o/r", url: PULL }] }, { pullStates: { [PULL]: "merged" }, partial: "pass 1 of step 2 (repeats)" })] },
  "finished, completed in the tracker": { runs: [finishedAs("B-1", { kind: "checked", reason: "r" }, { trackerState: "completed" })] },
  "finished, crashed": { runs: [finishedAs("B-1", { kind: "crashed", reason: "r" })] },
  "off the board, not read yet": {},
  "off the board, completed": { off: facts({ ticket: ticketOf("B-1", { statusType: "completed" }) }) },
  "off the board, canceled": { off: facts({ ticket: ticketOf("B-1", { statusType: "canceled" }) }) },
  "off the board, a duplicate": { off: facts({ ticket: ticketOf("B-1", { statusType: "duplicate" }) }) },
  "off the board, a pull request open": { off: facts({ pulls: { [PULL]: "open" } }) },
  "off the board, claimed by another instance": { off: facts({ heldBy: "other.deadbeef" }) },
};

for (const [name, { runs = [], off }] of Object.entries(NO_ITEM)) {
  test(`HEY-263: no item for a blocker that is alive or not judged: ${name}`, () => {
    assert.deepEqual(walk([waiting("A-1", "B-1"), ...runs], off === undefined ? {} : { "B-1": off }).roots, []);
  });
}

test("HEY-263: a blocker the tracker's state is unknown of is not judged", () => {
  const stopped = runOf("A-1", "queued", { stoppedForBlocker: { keys: ["B-1"] } } as unknown as Partial<Entry>);
  assert.deepEqual(walk([stopped], { "B-1": facts() }).roots, []);
});

test("HEY-263: a finished run marked as waiting on a ticket is followed to it", () => {
  const waiter = finishedAs("B-1", { kind: "checked", reason: "r" }, { waitingOnTicket: { key: "B-2", reason: "r", since: T0 } });
  const found = walk([waiting("A-1", "B-1"), waiter], { "B-2": facts({ ticket: ticketOf("B-2") }) });
  assert.deepEqual(summary(found), [["B-2", ["A-1 through B-1"]]]);
});

test("HEY-263: an off-board blocker a person parked says so", () => {
  const parked = ticketOf("B-1", { labels: [{ name: "do not queue", group: null }] });
  assert.match(walk([waiting("A-1", "B-1")], { "B-1": facts({ ticket: parked }) }).roots[0].reason, /with no run on the board; a person parked it$/);
});

test("HEY-263: a blocker the tracker does not have is dead, and only queuing the waiter again ends the wait, since unlink refuses it", () => {
  const [root] = walk([waiting("A-1", "B-1")], { "B-1": facts({ ticket: null }) }).roots;
  assert.match(root.reason, /the tracker has no ticket by that key$/);
  assert.equal(root.act, 'remove(key: "A-1", confirm: true) then queue(keys: ["A-1"]) drops the wait');
});

const PARTIAL = { kind: "ready-pr", prs: [{ repo: "o/r", url: PULL }] } as const;

/** How a finished blocker is started again, by how it ended. */
const STARTS: Readonly<Record<string, StartCase>> = {
  "a merged partial run": { run: finishedAs("B-1", PARTIAL, { pullStates: { [PULL]: "merged" }, partial: "step 1 of 2", declared: { kind: "refs", urls: [PULL] } } as unknown as Partial<Entry>), start: /^queue\(keys: \["B-1"\]\) starts what remains/ },
  "a result with no open pull request": { run: finishedAs("B-1", PARTIAL, { pullStates: { [PULL]: "closed" } }), start: /^dismiss\(key: "B-1", confirm: true\) then queue/ },
  "parked on a question": { run: finishedAs("B-1", { kind: "needs-human", reason: "r" }, { workspace: "w1" }), start: /^answer its run .*close\(key: "B-1", confirm: true\) then retry/ },
  "stopped at its plan": { run: finishedAs("B-1", { kind: "needs-human", reason: "r" }, { workspace: "w1", plan: { model: "opus", effort: "max" }, repos: [] }), start: /^retry\(key: "B-1"\) starts it again/ },
  "stopped at its plan with a worktree": { run: finishedAs("B-1", { kind: "needs-human", reason: "r" }, { workspace: "w1", plan: { model: "opus", effort: "max" }, repos: ["agent-org"] }), start: /close\(key: "B-1", confirm: true\) then retry/ },
  "handed back": { run: finishedAs("B-1", { kind: "needs-human", reason: "r" }), start: /^retry\(key: "B-1"\) starts it again/ },
};

for (const [name, { run, start }] of Object.entries(STARTS)) {
  test(`HEY-263: the call that starts a finished blocker again: ${name}`, () => {
    assert.match(walk([waiting("A-1", "B-1"), run]).roots[0]?.act ?? "no root", start);
  });
}

/** A running run of A-1 whose idle worker declared a wait on `waits`. */
const parkedOn = (...waits: Record<string, unknown>[]): Entry => runOf("A-1", "running", { working: { reason: "w", at: T0, waiting: true, waits } } as unknown as Partial<Entry>);

const asking = finishedAs("B-1", { kind: "needs-human", reason: "r" }, { workspace: "w1", pullStates: { [PULL]: "open" }, opened: [{ repo: "o/r", url: PULL }] });

/** A running run on the declared `wait` is held by the parked run of B-1, which the root names with the call that answers it. */
function assertHeldByAsking(wait: Record<string, unknown>): void {
  const found = walk([parkedOn(wait), asking]);
  assert.deepEqual(summary(found), [["B-1", ["A-1"]]]);
  assert.match(found.roots[0].reason, /^A-1 waits on B-1, which nobody is working on: its run finished as needs-human/);
  assert.match(found.roots[0].act, /^answer its run /);
  assert.doesNotMatch(found.roots[0].act, /unlink/, "a declared wait is no relation to remove");
}

test("HEY-666: a running run that waits on a blocker parked on a person is held by it, its open pull request or not", () => {
  for (const wait of [{ kind: "pullRequest", url: PULL, until: "merged" }, { kind: "ticket", key: "B-1", until: "merged" }]) assertHeldByAsking(wait);
  const queued = walk([waiting("A-2", "B-1"), asking]);
  assert.deepEqual(summary(queued), [["B-1", ["A-2"]]], "a queued run is held the same way");
});

test("HEY-666: a running run with no wait on another ticket holds nothing up", () => {
  const ownPull = parkedOn({ kind: "pullRequest", url: PULL, until: "merged" });
  const opened = [{ repo: "o/r", url: PULL }];
  assert.deepEqual(walk([{ ...ownPull, opened } as Entry]).roots, [], "a wait on its own pull request is no loop");
  assert.deepEqual(walk([runOf("A-1", "running"), asking]).roots, []);
  assert.deepEqual(walk([finishedAs("A-1", { kind: "needs-human", reason: "r" }, { workspace: "w1" })]).roots, []);
});

test("HEY-666: a parked run whose question its pull request already answered is not dead", () => {
  const answered = { ...asking, pullHeads: { [PULL]: { head: "h", approved: true, review: "approved", red: [], pending: [] } }, outcomeHeads: { [PULL]: "g" } } as unknown as Entry;
  assert.deepEqual(walk([waiting("A-2", "B-1"), answered]).roots, []);
});

test("HEY-666: a loop through a running run's declared wait is the wait cycle pass's, and no dead blocker", () => {
  const other = runOf("B-1", "running", { working: { reason: "w", at: T0, waiting: true, waits: [{ kind: "ticket", key: "A-1", until: "merged" }] } } as unknown as Partial<Entry>);
  assert.deepEqual(walk([parkedOn({ kind: "ticket", key: "B-1", until: "merged" }), other]).roots, []);
});

test("HEY-666: a loop that leaves the board is one no wait cycle pass sees, and is a root", () => {
  const found = walk([parkedOn({ kind: "ticket", key: "B-1", until: "merged" }), runOf("B-1", "queued", { waitingOnTicket: undefined, blockers: [blocker("B-2")] })], { "B-2": facts({ ticket: ticketOf("B-2"), blockers: [blocker("A-1")] }) });
  assert.deepEqual(summary(found), [["A-1", ["A-1", "B-1"]]]);
});

test("HEY-666: a finished run that keeps its terminal but asks nothing is still under way while its pull request is open", () => {
  const reviewed = finishedAs("B-1", { kind: "ready-pr", prs: [{ repo: "o/r", url: PULL }] }, { workspace: "w1", pullStates: { [PULL]: "open" }, opened: [{ repo: "o/r", url: PULL }] });
  assert.deepEqual(walk([waiting("A-2", "B-1"), reviewed]).roots, []);
});
