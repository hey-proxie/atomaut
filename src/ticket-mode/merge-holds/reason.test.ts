/**
 * HEY-694: which one reason label a held pull request gets, for each reason and where two apply, and that no label reads as a hold to anything that reads labels.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { holdersOf } from "../../holds/hold-label.ts";
import { eventsOfTimeline } from "../../trace/github-reads/github-events.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { Hold, Holds } from "./decide.types.ts";
import { reasonsOf } from "./reason.ts";
import type { ReasonLabel } from "./reason.types.ts";

const KEY = "A11-1239";
const URL = "https://github.com/a11ign/control/pull/300";
const OTHER = "https://github.com/a11ign/announcement-emulator/pull/552";
const PULLS = [{ repo: "control", url: URL }];

const round = (over: Partial<Entry> = {}): Entry => ({ ticket: { key: KEY }, phase: "running", review: PULLS, ...over }) as unknown as Entry;
const finished = (kind: string, over: Partial<Entry> = {}): Entry => round({ phase: "finished", outcome: { kind, prs: PULLS, reason: "r" } as Entry["outcome"], ...over });
const queueOf = (...entries: Entry[]): Queue => ({ entries }) as unknown as Queue;
const record = (over: Partial<Hold> = {}): Holds => ({ [URL]: { key: KEY, since: 1, ...over } });

const HAND = { byHand: { who: null, at: "t" } };
const ASK = { ask: { text: "run it", at: 1 } };
const SENT_BACK = { review: { head: "c1", by: "reviewer" } };
const REREVIEW = { review: { head: "c1", by: null } };
const REMOVED = { head: "c1", step: "held", removals: 3, held: true } as const;

const reasonFor = (queue: Queue, held: Holds): ReasonLabel | undefined => reasonsOf(queue, held).get(URL);
const reasonOnRecord = (queue: Queue, over: Partial<Hold> = {}) => reasonFor(queue, record(over));
const answerlessRound = queueOf(round({ review: undefined }));
const roundSparingIt = queueOf(round({ roundScope: { spares: { [URL]: "c1" }, unapproved: {} } }));
const spareAll = { spares: { [URL]: "c1" }, unapproved: {} };
const otherPull = [{ repo: "announcement-emulator", url: OTHER }];
const removedQueue = (card: object = REMOVED): Queue => queueOf(finished("ready-pr", { queueHeads: { [URL]: card as typeof REMOVED } }));

test("HEY-694: each reason has its label", () => {
  const person = { person: { by: "someone" } } as unknown as Partial<Hold>;
  const purpose = { onPurpose: { reason: "a release", who: null, at: "t" } };
  for (const hold of [HAND, person, purpose]) assert.equal(reasonOnRecord(queueOf(), hold), "held by a person");
  assert.equal(reasonOnRecord(queueOf(), ASK), "waits for an answer");
  for (const phase of ["queued", "starting", "running"] as const) assertReasonOfRound({ phase }, "worker is fixing");
  assert.equal(reasonOnRecord(queueOf(), SENT_BACK), "review asked for changes");
  assert.equal(reasonOnRecord(queueOf(), REREVIEW), "waits for review");
  assert.equal(reasonFor(removedQueue(), {}), "kept failing in the queue");
  for (const kind of ["crashed", "stopped", "needs-human"]) assertReasonOfRound(finished(kind), "worker stopped");
});

test("HEY-694: a first run or a retry still at work on a held pull request is fixing it, and a talk session is not", () => {
  assertReasonOfRound({ review: undefined }, "worker is fixing");
  assertReasonOfRound({ review: undefined, talk: true }, "worker stopped");
});

test("HEY-694: where two reasons apply, the first in the order is said", () => {
  const fixing = queueOf(round({ queueHeads: { [URL]: REMOVED } }));
  const crashed = queueOf(finished("crashed", { queueHeads: { [URL]: REMOVED } }));
  assert.equal(reasonOnRecord(fixing, { ...HAND, ...ASK }), "held by a person");
  assert.equal(reasonOnRecord(fixing, { ...ASK, ...SENT_BACK }), "waits for an answer");
  assert.equal(reasonOnRecord(fixing, SENT_BACK), "worker is fixing");
  assert.equal(reasonOnRecord(crashed, SENT_BACK), "review asked for changes");
  assert.equal(reasonOnRecord(crashed), "kept failing in the queue");
});

test("HEY-694: an ask that was answered, or let go, waits for no answer: the run is at work on it, or has stopped", () => {
  for (const over of [{ answered: true as const }, { dropped: true as const }]) assertClosedAsk({ ask: { ...ASK.ask, ...over } });
});

test("HEY-694: a round spared the pull request is not at work on it, and a talk session or a run parked clear of the merge is no round", () => {
  const spared = queueOf(round({ roundScope: spareAll }));
  const elsewhere = queueOf(round({ review: otherPull }));
  assert.equal(reasonOnRecord(spared), "worker stopped", "an earlier round's hold that is kept");
  assert.equal(reasonOnRecord(spared, SENT_BACK), "review asked for changes");
  const talk = queueOf(round({ talk: true }));
  assert.equal(reasonOnRecord(talk, REREVIEW), "waits for review");
  assert.equal(reasonOnRecord(elsewhere, REREVIEW), "waits for review", "a round about another pull request");
});

test("HEY-694: the queue's three removals are said only once the label is on, under the card a hold puts over them too", () => {
  const holding = { head: "c1", step: "named", removals: 3, note: "held", holding: { before: REMOVED } };
  assert.equal(reasonFor(removedQueue(holding), {}), "kept failing in the queue");
  const unlabelled = [{ ...REMOVED, held: false }, { ...REMOVED, step: "named" }];
  for (const card of unlabelled) assertNoReason(removedQueue(card));
});

test("HEY-694: a refused hold, a pull request the board does not hold, and one only another session holds (hold:orchestrator) get no label", () => {
  const live = queueOf(round());
  assert.equal(reasonOnRecord(live, { refused: true }), undefined);
  assertNoReason(queueOf(finished("ready-pr")));
  assert.equal(reasonOnRecord(queueOf()), undefined, "a record the sweep is about to lift");
});

test("HEY-694: no reason label reads as a hold: not to the arm bot's prefix, nor to the names the trace takes for a wait", () => {
  assert.equal(waitsRecorded("hold:board"), 1, "POSITIVE CONTROL: the hold is taken for a wait");
  for (const label of Object.keys(LABELS)) assertReadsAsNoHold(label);
});

/** The `label` of a held pull request whose run's entry has `over`. */
function assertReasonOfRound(over: Partial<Entry>, label: ReasonLabel): void {
  const queue = queueOf(round(over));
  assert.equal(reasonOnRecord(queue), label, `${over.phase} ${over.outcome?.kind ?? ""}`);
}

/** A hold for an ask that is `over`: the running run is at work on it, and one that crashed has stopped. */
function assertClosedAsk(over: Partial<Hold>): void {
  const crashed = queueOf(finished("crashed"));
  assert.equal(reasonOnRecord(answerlessRound, over), "worker is fixing");
  assert.equal(reasonOnRecord(roundSparingIt, over), "worker is fixing", "a round that is not for it, with the answer to hand");
  assert.equal(reasonOnRecord(crashed, over), "worker stopped");
}

/** No label for a pull request of `queue` the board has no record of, as one only `hold:orchestrator` holds. */
function assertNoReason(queue: Queue): void {
  assert.equal(reasonFor(queue, {}), undefined);
}

const LABELS = { "held by a person": true, "waits for an answer": true, "worker is fixing": true, "review asked for changes": true, "waits for review": true, "kept failing in the queue": true, "worker stopped": true } satisfies Record<ReasonLabel, true>;

function assertReadsAsNoHold(label: string): void {
  assert.deepEqual([holdersOf(["hold:board", label]), holdersOf([label])], [["hold:board"], []], label);
  assert.equal(waitsRecorded(label), 0, label);
}

/** What a trace keeps of a label `name` put on a pull request: one record for a wait, none for any other. */
function waitsRecorded(name: string): number {
  const event = { id: 1, event: "labeled", created_at: "2027-01-01T00:00:00Z", label: { name } };
  return eventsOfTimeline({ subject: { number: 1, isPull: true }, repo: "owner/repo", timeline: [event] }).length;
}
