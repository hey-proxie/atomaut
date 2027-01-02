import assert from "node:assert/strict";
import { test } from "node:test";

import type { Hold } from "../merge-holds/decide.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { RoundFacts } from "./index.types.ts";
import { roundOwed } from "./round-owed.ts";

const URL = "https://github.com/o/r/pull/1";

/** A finished run the board watches, with `over` on its entry. */
const run = (over: Partial<Entry> = {}): Entry => ({
  ticket: { key: "A-1" }, phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "r", url: URL }] },
  pullHeads: { [URL]: { head: "h", approved: false, review: "changes-requested" } }, ...over,
}) as unknown as Entry;

const owed = (entry: Entry, given: Partial<RoundFacts> = {}) => roundOwed({ entry, url: URL, hold: undefined, isAnswered: false, ...given });
const why = (entry: Entry, given?: Parameters<typeof owed>[1]): string => {
  const round = owed(entry, given);
  return round.state === "none" ? round.why : round.state;
};

test("HEY-679: a queued or running run has its round, and an answered review is owed none", () => {
  assert.equal(why(run({ phase: "queued" })), "queued");
  assert.equal(why(run({ phase: "running" })), "running");
  assert.equal(why(run(), { isAnswered: true }), "answered");
});

test("HEY-679: a watched run whose review the board has not read says so, and only that is unread", () => {
  assert.deepEqual(owed(run()), { state: "none", why: "the board has not read the review yet", unread: true });
});

test("HEY-679: each thing that keeps a finished run from a round is its reason", () => {
  for (const hold of [{ onPurpose: {} }, { byHand: {} }, { person: {} }]) assert.equal(why(run(), { hold: hold as unknown as Hold }), "it is held on purpose");
  assert.equal(why(run({ waitingOnTicket: { key: "A-2", reason: "r", since: 1 } })), "the run waits on A-2");
  assert.equal(why(run({ standoff: { url: URL, stage: "planner" } as Entry["standoff"] })), "a stand-off over its review is being decided");
  assert.equal(why(run({ standoff: { url: URL, stage: "done" } as Entry["standoff"] })), "its stand-off is over, and a person decides it");
  assert.equal(why(run({ standoff: { url: "other", stage: "planner" } as Entry["standoff"] })), "the board has not read the review yet");
  assert.equal(why(run({ handedBack: "x", rounds: 3 })), "the round cap is spent");
  assert.equal(why(run({ handedBack: "x", rounds: 2 })), "the run was handed to a person");
  assert.equal(why(run({ workspace: "w", outcome: { kind: "needs-human", reason: "r" } as Entry["outcome"] })), "its run is parked on a question");
  assert.equal(why(run({ outcome: { kind: "stopped" } as Entry["outcome"] })), "the board does not resume a run that ended stopped");
  assert.equal(why(run({ outcome: undefined })), "the board does not resume a run that ended without an outcome");
});
