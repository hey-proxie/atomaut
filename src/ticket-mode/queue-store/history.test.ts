import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import { emptyLedger, recordSettled, saveLedger } from "../ci-spend/ledger.ts";
import type { CiLedger } from "../ci-spend/ledger.types.ts";
import { recordRuns, settledAttempts } from "../ci-spend/store.ts";
import { ciViewOf } from "../ci-spend/view.ts";
import { CLOSING_READS_MS } from "../ci-spend/watch/read-schedule.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { historySweep, TEXTS_KEPT_MS, withoutOldHistory } from "./history.ts";
import { queueOf, withFields } from "./queue-fixture.ts";
import { createQueueStore } from "./store.ts";

const KEY = "NBF-1";
const URL = "https://github.com/o/r/pull/1";
const START = Date.parse("2026-12-01T10:00:00Z");
const ENDED = START + 60 * 60_000;
const LATER = ENDED + CLOSING_READS_MS;
const TEXT = { updatedAt: null, hash: "h", description: "d", readAt: 1 };

const minutesOf = (count: number, startedAt = START) => ({ labels: ["ubuntu-latest"], startedAt: new Date(startedAt).toISOString(), completedAt: new Date(startedAt + count * 60_000).toISOString() });
const run = (id: number, over: Partial<BranchCiRun> = {}): BranchCiRun => ({ id, headSha: `sha-${id}`, createdAt: new Date(START).toISOString(), status: "completed", jobs: [minutesOf(5)], ...over });

/** The texts the first ticket keeps when the queue of `ended(fields)` is cut at `now`, where `fields` changes the run. */
const briefedTextsAt = (fields: Partial<Entry>, now: number) => cutAt(ended(fields), now).entries[0].briefedAgainst;

/** NBF-1 finished with its one pull request merged and its closing read made, `fields` over it, and `runs` read for it. */
function ended(fields: Partial<Entry> = {}, runs: readonly BranchCiRun[] = [run(1), run(2)]): Queue {
  const entry: Partial<Entry> = { phase: "finished", trackerState: "completed", repos: ["r"], startedAt: START, ciSince: START, finishedAt: ENDED, outcome: { kind: "ready-pr", prs: [{ repo: "o/r", url: URL }] } as Entry["outcome"], pullStates: { [URL]: "merged" }, briefedAgainst: TEXT, ...fields };
  const queue = recordRuns(withFields(queueOf(KEY), KEY, entry), KEY, { read: runs, now: ENDED });
  return { ...queue, ciSpend: { [KEY]: { ...present(queue.ciSpend, "the CI spend of the queue")[KEY], closedReadAt: ENDED } } };
}

const ledgerOf = (queue: Queue): CiLedger => recordSettled(emptyLedger(START), Object.values(queue.ciSpend?.[KEY]?.runs ?? {}), ENDED);
const cutAt = (queue: Queue, now: number, ledger = ledgerOf(queue)): Queue => withoutOldHistory(queue, ledger, now);
const jobsHeld = (queue: Queue): number => Object.values(queue.ciSpend?.[KEY]?.runs ?? {}).flatMap(({ jobs }) => jobs).length;
const viewOf = (queue: Queue) => ciViewOf(queue, queue.entries[0], 300);

test("HEY-274: a day after its closing read a ticket's jobs become a total, the page's figures stay, and each run's id and attempt is kept", () => {
  const queue = ended();
  assert.equal(jobsHeld(cutAt(queue, LATER - 1)), 2, "not before");
  const cut = cutAt(queue, LATER);
  assert.deepEqual([jobsHeld(cut), viewOf(cut)], [0, viewOf(queue)]);
  assert.deepEqual(viewOf(cut)?.ticket, { pushes: 2, jobs: 2, weighted: 10 });
  assert.deepEqual([...settledAttempts(cut, KEY)], [[1, 1], [2, 1]]);
  assert.deepEqual(cutAt(cut, LATER), cut, "a second cut changes nothing");
});

const STILL_READ: readonly (readonly [string, Partial<Entry>])[] = [
  ["the budget reads those of a live run", { phase: "running" }],
  ["the budget reads those of a run with a pull request open", { pullStates: { [URL]: "open" } }],
  ["a run queued again is live soon", { phase: "queued" }],
];
for (const [why, fields] of STILL_READ) {
  test(`HEY-274: jobs that something reads are kept: ${why}`, () => {
    const cut = cutAt(ended(fields), LATER);
    assert.equal(jobsHeld(cut), 2);
  });
}

test("HEY-274: jobs are kept until the closing read is made, and until the CI ledger has counted them", () => {
  const queue = ended();
  const unread: Queue = { ...queue, ciSpend: { [KEY]: { ...present(queue.ciSpend, "the CI spend of the queue")[KEY], closedReadAt: undefined } } };
  const unreadCut = cutAt(unread, LATER);
  assert.equal(jobsHeld(unreadCut), 2);
  const unledgeredCut = cutAt(queue, LATER, emptyLedger(START));
  assert.equal(jobsHeld(unledgeredCut), 2);
});

test("HEY-274: a run that never completed stays, and its commit, which the total has, is still one push", () => {
  const queue = ended({}, [run(1), run(2), run(3, { headSha: "sha-2", status: "in_progress" })]);
  const cut = cutAt(queue, LATER);
  assert.deepEqual([Object.keys(present(cut.ciSpend, "the CI spend of the cut queue")[KEY].runs), viewOf(cut)], [["3"], viewOf(queue)]);
});

test("HEY-274: a new workflow run on a commit the total has is no new push", () => {
  const again = recordRuns(cutAt(ended(), LATER), KEY, { read: [run(9, { headSha: "sha-1", jobs: [minutesOf(4, LATER)] })], now: LATER });
  assert.deepEqual(viewOf(again)?.ticket, { pushes: 2, jobs: 3, weighted: 14 });
});

test("HEY-274: the jobs of a re-run count though another run was totalled after they started", () => {
  const cut = cutAt(ended({}, [run(1)]), LATER);
  const other = recordRuns(cut, KEY, { read: [run(1, { attempt: 2, status: "in_progress", jobs: [minutesOf(5)] }), run(2, { jobs: [minutesOf(4, LATER + 60_000)] })], now: LATER + 9 * 60_000 });
  const offTheBoard = cutAt({ ...other, entries: [] }, LATER + 9 * 60_000);
  const back = recordRuns({ ...offTheBoard, entries: other.entries }, KEY, { read: [run(1, { attempt: 2, jobs: [minutesOf(5), minutesOf(30, LATER + 30_000)] })], now: LATER + 40 * 60_000 });
  assert.deepEqual(viewOf(back)?.ticket, { pushes: 2, jobs: 3, weighted: 39 });
});

test("HEY-274: a host that tells no attempts has its re-runs counted by when their jobs started", () => {
  const cut = cutAt(ended({}, [run(1)]), LATER);
  const again = recordRuns(cut, KEY, { read: [run(1, { jobs: [minutesOf(5), minutesOf(3, LATER)] })], now: LATER });
  assert.equal(viewOf(again)?.ticket.weighted, 8);
  const spendWithNoNewJob = present(recordRuns(cut, KEY, { read: [run(1)], now: LATER }).ciSpend, "the CI spend after recording the re-run");
  assert.deepEqual(spendWithNoNewJob[KEY].runs, {}, "and a run with no new job adds nothing");
});

test("HEY-274: after the total only new CI is added: a run it has adds nothing, a re-run of one its new jobs and no push, a new run all of it", () => {
  const cut = cutAt(ended(), LATER);
  const again = recordRuns(cut, KEY, { read: [run(1), run(2, { attempt: 2, jobs: [minutesOf(5), minutesOf(3, LATER)] }), run(4, { createdAt: new Date(LATER).toISOString(), jobs: [minutesOf(7, LATER)] })], now: LATER });
  assert.deepEqual(viewOf(again)?.ticket, { pushes: 3, jobs: 4, weighted: 20 });
  assert.deepEqual([...settledAttempts(again, KEY)], [[1, 1], [2, 2], [4, 1]]);
  const requeued = withFields(again, KEY, { ciSince: LATER });
  assert.deepEqual(viewOf(requeued)?.run, { pushes: 1, jobs: 1, weighted: 7 }, "a later run of the ticket has none of the total");
  const settled = recordSettled(ledgerOf(ended()), Object.values(present(again.ciSpend, "the CI spend after the new run")[KEY].runs), LATER);
  const twice = cutAt(again, LATER + CLOSING_READS_MS, settled);
  assert.deepEqual([jobsHeld(twice), viewOf(twice)], [0, viewOf(again)], "and it is totalled in turn");
});

test("HEY-274: the texts of a settled ticket go 14 days after its run ended, and no other ticket's do", () => {
  const old = ENDED + TEXTS_KEPT_MS;
  assert.deepEqual([briefedTextsAt({}, old - 1), briefedTextsAt({}, old)], [TEXT, undefined]);
  assert.deepEqual([briefedTextsAt({ trackerState: "started" }, old), briefedTextsAt({ phase: "queued" }, old), briefedTextsAt({ pullStates: { [URL]: "open" } }, old)], [TEXT, TEXT, TEXT]);
});

test("HEY-274: the sweep cuts what the ledger has counted, does nothing before there is a ledger, and throws on one it cannot read", () => {
  const ledgerPath = join(temporaryDirectory("history-"), "ci-days.json");
  let queue = ended();
  const sweep = historySweep({ store: { get: () => queue, set: (next) => { queue = next; } }, ledgerPath, now: () => LATER });
  sweep();
  assert.equal(jobsHeld(queue), 2);
  saveLedger(ledgerPath, ledgerOf(queue));
  sweep();
  assert.equal(jobsHeld(queue), 0);
  writeFileSync(ledgerPath, "{}");
  assert.throws(sweep, /not a CI ledger/);
});

test("HEY-274: a sweep that finds nothing to cut saves nothing", () => {
  const ledgerPath = join(temporaryDirectory("history-"), "ci-days.json");
  const queue = ended({ phase: "running" });
  saveLedger(ledgerPath, ledgerOf(queue));
  let saves = 0;
  const store = createQueueStore(queue, { save: () => { saves += 1; }, err: assert.fail });
  const sweep = historySweep({ store, ledgerPath, now: () => LATER });
  sweep();
  assert.equal(saves, 1, "a store's first set after a load is always saved");
  sweep();
  assert.deepEqual([saves, store.get() === queue], [1, true]);
});

const recordsAt = (now: number) => cutAt(ended({ boardRecords: ["Arm it."] }), now).entries[0].boardRecords;

test("HEY-406: the record of the board's own entries goes with the texts it is compared with", () => {
  const old = ENDED + TEXTS_KEPT_MS;
  assert.deepEqual([recordsAt(old - 1), recordsAt(old)], [["Arm it."], undefined]);
});
