import assert from "node:assert/strict";
import { test } from "node:test";

import type { Hold } from "../merge-holds/decide.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { WaitFacts } from "./index.types.ts";
import { causeWords, waitsFor } from "./waits-for.ts";

const AT = Date.parse("2027-01-01T14:03:00Z");
const FACTS: WaitFacts = { hold: { key: "A-1", since: AT }, entry: undefined, head: { head: "564cac6abcdef" }, removed: undefined, cause: "red checks", place: undefined, isPaused: false, unread: null, owed: undefined };
const waits = (over: Partial<WaitFacts>) => waitsFor({ ...FACTS, ...over });
const entry = (over: Partial<Entry>): Entry => ({ ticket: { key: "A-1" }, phase: "queued", queuedAt: AT, ...over }) as unknown as Entry;
const hold = (over: Partial<Hold>): Hold => ({ key: "A-1", since: AT, ...over });

test("HEY-679: a person's hold and a hold on purpose are said in their own words, whatever else the run does", () => {
  const running = entry({ phase: "running" });
  assert.match(waits({ entry: running, hold: hold({ byHand: { who: "sam", at: "2027-01-01T10:00:00Z" } }) }).line, /^held by sam \(taken out of the merge queue with disarm/);
  const onPurpose = waits({ entry: running, hold: hold({ onPurpose: { reason: "the release", who: null, at: "x" } }) });
  assert.match(onPurpose.line, /waiting for the release/);
  assert.equal(onPurpose.action, "`release_pr` ends it.");
  assert.match(waits({ entry: running, hold: hold({ person: { by: "sam", draft: true } as unknown as Hold["person"] }) }).action, /Lift your hold/);
  assert.match(waits({ entry: running, hold: hold({ ask: { text: "which one?", at: AT } }) }).action, /Answer the run's ask/);
});

test("HEY-679: a worker at work is named with what it answers and since when, before anything else", () => {
  for (const phase of ["starting", "running"] as const) assert.equal(waits({ entry: entry({ phase, startedAt: AT }) }).line, "its worker is at work on red checks, since 14:03Z");
  assert.equal(waits({ entry: entry({ phase: "running" }) }).line, "its worker is at work on red checks");
});

test("HEY-679: a queued round waits for a place, whose number only the detail gives, or for room on the host", () => {
  assert.deepEqual(waits({ entry: entry({}), place: 1 }), { line: "waits for a free place for its round (red checks), queued 14:03Z", detail: ": 1st in line", action: "The board lifts the hold itself: nothing to do here." });
  for (const [place, words] of [[2, "2nd"], [3, "3rd"], [4, "4th"], [11, "11th"], [12, "12th"], [13, "13th"], [21, "21st"], [112, "112th"]] as const) assert.equal(waits({ entry: entry({}), place }).detail, `: ${words} in line`);
  const unfit = waits({ entry: entry({ fitWait: { wait: "needs 4 GiB, 3 GiB free", brief: "memory" } }), place: 1 });
  assert.equal(unfit.line, "waits for room on the host for its round");
  assert.equal(unfit.detail, ": needs 4 GiB, 3 GiB free");
  assert.equal(waits({ entry: entry({}), isPaused: true }).line, "waits for its round (red checks) to start, queued 14:03Z: the queue is paused");
  assert.equal(waits({ entry: entry({}) }).line, "waits for its round (red checks) to start, queued 14:03Z: something on its card holds it back");
  assert.equal(waits({ entry: entry({}), unread: "blockers unread: not read yet" }).line, "waits for its round (red checks) to start, queued 14:03Z: blockers unread: not read yet");
});

test("HEY-679: then a round that is not queued, a removal, the checks, the review, and else that the board cannot say", () => {
  const finished = entry({ phase: "finished", outcome: { kind: "reviewed" } as Entry["outcome"] });
  const owed = { state: "none", why: "the round cap is spent" } as const;
  assert.equal(waits({ entry: finished, owed, head: { head: "564cac6abcdef", pending: ["x"] } }).line, "waits for a round that is not queued: the round cap is spent");
  assert.equal(waits({ entry: finished, owed: { state: "answered" } }).line, "waits for a review of 564cac6");
  const removed = { head: "abcdef0123", step: "held" as const, removals: 3, jobs: ["runtime-browser (4)"], tests: ["test_shuts_itself", "test_timer"].map((name) => ({ job: "runtime-browser (4)", name: `${name} (test_a.Open.${name})` })) };
  assert.deepEqual(waits({ removed, head: { head: "564cac6abcdef", pending: ["x"] } }), {
    line: "waits for a push or `release_pr`: the merge queue removed it 3 times at abcdef0, by test_shuts_itself, test_timer (runtime-browser (4))",
    action: "To go on, push to it, or end the hold with `release_pr` and a reason: the board takes the label off then.",
  });
  for (const head of [{ head: "564cac6abcdef", pending: ["gate"] }, { head: "564cac6abcdef", red: ["lint"] }]) assert.equal(waits({ entry: finished, head }).line, "waits for its checks at 564cac6");
  assert.equal(waits({ head: undefined, hold: hold({ review: { head: "1234567890", by: null } }) }).line, "waits for a review of 1234567");
  assert.deepEqual(waits({ head: { head: "h", review: "approved" } }), { line: "the board cannot say what this waits for", action: "Read the run's card on the board.", unknown: true });
  assert.equal(waits({ head: undefined }).unknown, true);
});

test("HEY-679: a round answers what queued it, and review feedback is told apart by what the pull request reads", () => {
  assert.equal(causeWords("checks", undefined), "red checks");
  assert.equal(causeWords("conflict", undefined), "a conflict");
  assert.equal(causeWords("feedback", { review: "changes-requested" }), "changes requested");
  assert.equal(causeWords("feedback", { red: ["lint"] }), "red checks");
  assert.equal(causeWords(null, undefined), "feedback on the pull request");
});

test("HEY-679: a run that ended without answering its round says how it ended, and an answered or reviewed one does not", () => {
  const over = (kind: string) => entry({ phase: "finished", outcome: { kind } as Entry["outcome"] });
  assert.equal(waits({ entry: over("crashed") }).line, "waits for a round to answer it: the run ended crashed and answered nothing");
  assert.equal(waits({ entry: entry({ phase: "finished" }) }).line, "waits for a round to answer it: the run ended without an outcome and answered nothing");
  assert.equal(waits({ entry: over("reviewed") }).line, "waits for a review of 564cac6");
  assert.equal(waits({ entry: over("crashed"), hold: hold({ review: { head: "1234567890", by: "sam" } }) }).line, "waits for a review of 1234567");
});

test("HEY-679: a label the code host refused to change is named with what it said, when nothing else explains the hold", () => {
  assert.equal(waits({ head: undefined, hold: hold({ refused: true, why: "HTTP 403" }) }).line, "waits for the code host to take the change of its label: HTTP 403");
  assert.equal(waits({ head: undefined, hold: hold({ refused: true }) }).line, "waits for the code host to take the change of its label: it refused");
});

test("HEY-679: a hold left on a run that answered its round waits for the board to take the label off", () => {
  const answered = entry({ phase: "finished", outcome: { kind: "reviewed" } as Entry["outcome"] });
  assert.equal(waits({ entry: answered, head: undefined }).line, "waits for the board to take its label off: the run answered its round");
});
