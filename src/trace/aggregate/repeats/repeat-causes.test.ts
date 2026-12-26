// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every source is an injected fixture; `aggregate` is a pure function and calls no `gh`
import assert from "node:assert/strict";
import { test } from "node:test";
import { NOT_DERIVABLE, renderAggregate } from "../../aggregate.ts";
import type { RedeliveredCause, Share, Split } from "../index.types.ts";
import type { CauseDollars, CauseMedianGap, CauseRepeatCount, ClassCauses, ClassIdentity } from "./repeat-causes.types.ts";
import { WEEK_B, assertNear, turn, wake, github, WEEK_B_TURNS, EVENTS, report, weekOf, present } from "../aggregate-fixture.ts";

const causeEvents = (extra: never[]) => [
  turn({ row: null, when: "2026-09-29T08:05:00Z", session: "worker-9", cost: 1, wakeId: "wake:c:2" }), turn({ row: null, when: "2026-09-29T08:25:00Z", session: "worker-9", cost: 2, wakeId: "wake:c:3" }),
  turn({ row: null, when: "2026-09-29T08:45:00Z", session: "worker-9", cost: 4, wakeId: "wake:c:4" }), turn({ row: null, when: "2026-09-29T09:05:00Z", session: "worker-9", cost: null, wakeId: "wake:c:5", model: "<synthetic>" }),
  wake({ id: "wake:c:0", when: "2026-09-22T08:00:00Z", session: "worker-9", causeKey: "worker-9/answer-owed/row-9", extra: { cause: "answer-owed" } }),
  wake({ id: "wake:c:1", when: "2026-09-29T08:00:00Z", session: "worker-9", causeKey: "worker-9/pr-checks-failing/pr-9/abc", extra: { cause: "pr-checks-failing" } }),
  wake({ id: "wake:c:2", when: "2026-09-29T08:20:00Z", session: "worker-9", causeKey: "worker-9/pr-checks-failing/pr-9/abc", extra: { cause: "pr-checks-failing" } }),
  wake({ id: "wake:c:3", when: "2026-09-29T08:40:00Z", session: "worker-9", causeKey: "worker-9/pr-checks-failing/pr-9/abc", extra: { cause: "pr-checks-failing" } }),
  wake({ id: "wake:c:4", when: "2026-09-29T09:00:00Z", session: "worker-9", causeKey: "worker-9/pr-checks-failing/pr-9/abc@deferred:2", extra: { cause: "pr-checks-failing" } }),
  wake({ id: "wake:c:5", when: "2026-09-29T10:00:00Z", session: "worker-9", causeKey: "worker-9/answer-owed/row-9", extra: { cause: "answer-owed" } }),
  ...extra,
];
const causesOf = (events: any[]) => weekOf(report({ events }), WEEK_B).repeats.classes.find((entry: ClassIdentity) => entry.id === "redelivered");

test("BY GATE CAUSE: repeats, distinct keys, median gap and dollars per cause, the DEAREST first (not the most repeats), and a deferral retry its own row", () => {
  const redelivered = causesOf(causeEvents([]));
  assert.deepEqual(redelivered.causes.map(({ cause, deferred, count, keys }: RedeliveredCause) => [cause, deferred, count, keys]), [["pr-checks-failing", true, 1, 1], ["pr-checks-failing", false, 2, 1], ["answer-owed", false, 1, 1]]);
  assert.deepEqual(redelivered.causes.map((own: CauseMedianGap) => own.medianGapMs), [20 * 60 * 1000, 20 * 60 * 1000, (7 * 24 + 2) * 60 * 60 * 1000]);
  assert.deepEqual(redelivered.causes.map((own: CauseDollars) => [own.dollars, own.floor]), [[4, false], [3, false], [NOT_DERIVABLE, true]]);
  assert.equal(redelivered.count, redelivered.causes.reduce((sum: any, own: CauseRepeatCount) => sum + own.count, 0), "the rows add up to the class");
  assertNear((redelivered.dollars), 7);
});

test("BY GATE CAUSE: the report prints the table under the re-delivered line, the dearest cause first; a week with no repeats prints none (positive control: week B does)", () => {
  const printed = renderAggregate(report({ events: causeEvents([]) }));
  const lines = printed.split("\n");
  const head = lines.findIndex((line) => line.includes("by gate cause"));
  assert.ok(lines[head - 1].includes("re-delivered orders"), "the table sits directly under the class line");
  assert.match(lines[head + 1], /pr-checks-failing @deferred\s+1\s+1\s+20 min\b.*\$4\.0+$/);
  assert.match(lines[head + 2], /pr-checks-failing\s+2\s+1\s+20 min\b.*\$3\.0+$/);
  assert.match(lines[head + 3], /answer-owed\s+1\s+1\s+170\.0h\b.*dollars: not derivable/);
  const quiet = renderAggregate(report({ events: EVENTS.filter((event) => event.kind !== "wake") }));
  assert.equal(quiet.includes("by gate cause"), false, "no repeats, no table");
  const withoutWakes = EVENTS.filter((event) => event.kind !== "wake");
  assert.equal(weekOf(report({ events: withoutWakes }), WEEK_B).repeats.classes[0].causes.length, 0);
});

test("BY GATE CAUSE: a fixture whose repeats are all one cause prints that cause first and alone", () => {
  const only = weekOf(report({ events: [...WEEK_B_TURNS, wake({ id: "a", when: "2026-09-29T08:00:00Z", session: "ceo", causeKey: "ceo/answer-owed/row-1", extra: { cause: "answer-owed" } }), wake({ id: "b", when: "2026-09-29T09:00:00Z", session: "ceo", causeKey: "ceo/answer-owed/row-1", extra: { cause: "answer-owed" } })] }), WEEK_B)
    .repeats.classes[0];
  assert.deepEqual(only.causes.map(({ cause, count }: RedeliveredCause) => [cause, count]), [["answer-owed", 1]]);
});


/** Each cause's repeats are split after a change, unchanged or unexplained, read from the store's GitHub record: a repeat is in exactly one. */
const ROW_KEY = "worker-11/ready-row-unclaimed/row-11";
const SPLIT_ROW = [
  github("filed", "2026-09-29T07:00:00Z", { row: 11 }),
  github("released", "2026-09-29T08:30:00Z", { row: 11, claimant: "worker-11" }),
  github("claimed", "2026-09-29T09:00:00Z", { row: 11, claimant: "worker-11" }),
  github("released", "2026-09-29T10:00:01Z", { row: 11, claimant: "worker-11" }),
  wake({ id: "wake:s:1", when: "2026-09-29T08:00:00Z", session: "worker-11", causeKey: ROW_KEY, extra: { cause: "ready-row-unclaimed" } }),
  wake({ id: "wake:s:2", when: "2026-09-29T09:00:00Z", session: "worker-11", causeKey: ROW_KEY, extra: { cause: "ready-row-unclaimed" } }),
  wake({ id: "wake:s:3", when: "2026-09-29T10:00:00Z", session: "worker-11", causeKey: ROW_KEY, extra: { cause: "ready-row-unclaimed" } }),
  turn({ row: null, when: "2026-09-29T09:05:00Z", session: "worker-11", cost: 3, wakeId: "wake:s:2" }), turn({ row: null, when: "2026-09-29T10:05:00Z", session: "worker-11", cost: 5, wakeId: "wake:s:3" }),
];
const causeOf = (entry: ClassCauses, name: string) => present(entry.causes.find((own) => own.cause === name));
const figures = (share: Share) => [share.count, share.dollars];
const headWakes = (session: string, causeKey: string, cause: string) => [0, 20, 40].map((minute, index) => wake({ id: `wake:h:${session}:${index}`, when: `2026-09-29T08:${String(minute).padStart(2, "0")}:00Z`, session: session, causeKey: causeKey, extra: { cause } }));
const checksWakes = (session: string, causeKey: string) => [0, 20, 40].map((minute, index) => wake({ id: `wake:c:${session}:${index}`, when: `2026-09-29T08:${String(minute).padStart(2, "0")}:00Z`, session: session, causeKey: causeKey, extra: { cause: "pr-checks-failing" } }));
const movedOnPull = (pr: number) => [
  github("opened", "2026-09-29T07:00:00Z", { pr }), github("head_moved", "2026-09-29T08:10:00Z", { pr, headSha: "ffffffff00112233" }),
  github("head_moved", "2026-09-29T08:30:00Z", { pr, headSha: "abcdef1234567890" }),
];
const priced = (value: any) => (typeof value === "number" ? value : 0);
/**
 * The three parts of a cause add up to its repeats and its dollars: a breakdown that does not is RED.
 * @param own the cause, with its split of repeats
 * @param own.count the repeats of the cause
 * @param own.cause the name of the cause
 * @param own.dollars the dollars of the repeats, or not derivable
 * @param own.split the three parts of the repeats: after a change, unchanged and unexplained
 */
function assertAddsUp(own: RedeliveredCause) {
  const parts = Object.values(own.split);
  assert.equal(parts.reduce((sum, part) => sum + part.count, 0), own.count, `${own.cause}: after a change + unchanged + unexplained must be the cause's repeats`);
  assertNear(parts.reduce((sum, part) => sum + priced(part.dollars), 0), priced(own.dollars));
}

test("SPLIT: one repeat after a release and one with no change in between read after a change 1 and unchanged 1, each with its own dollars; a change at or before the previous delivery, or after the repeat, is no change", () => {
  const own = causeOf(causesOf(SPLIT_ROW), "ready-row-unclaimed");
  assert.deepEqual([own.count, ...Object.values(own.split).map(figures)], [2, [1, 3], [1, 5], [0, 0]]);
  assertAddsUp(own);
});

test("SPLIT: a repeat whose row has no GitHub events, and one whose key names no subject, read unexplained and are in neither column (never folded into unchanged)", () => {
  const own = causeOf(causesOf([...SPLIT_ROW, github("filed", "2026-09-29T07:00:00Z", { row: 99 }),
    wake({ id: "wake:u:1", when: "2026-09-29T11:00:00Z", session: "worker-12", causeKey: "worker-12/ready-row-unclaimed/row-12", extra: { cause: "unheld" } }), wake({ id: "wake:u:2", when: "2026-09-29T11:30:00Z", session: "worker-12", causeKey: "worker-12/ready-row-unclaimed/row-12", extra: { cause: "unheld" } }),
    wake({ id: "wake:n:1", when: "2026-09-29T11:00:00Z", session: "ceo", causeKey: "ceo/org-health/some-signal", extra: { cause: "unnamed" } }), wake({ id: "wake:n:2", when: "2026-09-29T11:30:00Z", session: "ceo", causeKey: "ceo/org-health/some-signal", extra: { cause: "unnamed" } })]), "unheld");
  assert.deepEqual([own.count, ...Object.values(own.split).map((share) => share.count)], [1, 0, 0, 1], "row 12 has no events in the store");
  const unnamed = causeOf(causesOf([wake({ id: "wake:n:1", when: "2026-09-29T11:00:00Z", session: "worker-13", causeKey: "worker-13/org-health/some-signal", extra: { cause: "unnamed" } }),
    wake({ id: "wake:n:2", when: "2026-09-29T11:30:00Z", session: "worker-13", causeKey: "worker-13/org-health/some-signal", extra: { cause: "unnamed" } }), github("filed", "2026-09-29T07:00:00Z", { row: 13 })]), "unnamed");
  assert.deepEqual(Object.values(unnamed.split).map((share) => share.count), [0, 0, 1], "the session's NAME is worker-13, but the key names no row: the store's attribution is not the order's subject");
  assertAddsUp(own);
  assertAddsUp(unnamed);
});

test("SPLIT: a key that carries a head reads after a change when the head moved to a DIFFERENT one; the same head, a CI run, a review, and a head moved on a key with no head are not", () => {
  const key = "worker-21/pr-checks-failing/pr-21/abcdef12";
  const bare = "worker-22/pr-review-blocked/pr-22";
  const own = causeOf(causesOf([
    github("opened", "2026-09-29T07:00:00Z", { pr: 21 }), github("head_moved", "2026-09-29T08:10:00Z", { pr: 21, headSha: "ffffffff00112233" }),
    github("head_moved", "2026-09-29T08:30:00Z", { pr: 21, headSha: "abcdef1234567890" }), github("ci_run", "2026-09-29T08:35:00Z", { pr: 21, headSha: "abcdef1234567890" }),
    github("opened", "2026-09-29T07:00:00Z", { pr: 22 }), github("head_moved", "2026-09-29T08:10:00Z", { pr: 22, headSha: "ffffffff00112233" }), github("reviewed", "2026-09-29T08:30:00Z", { pr: 22 }),
    ...headWakes("worker-21", key, "pr-checks-failing"), ...headWakes("worker-22", bare, "pr-review-blocked"),
  ]), "pr-checks-failing");
  assert.deepEqual(Object.values(own.split).map((share) => share.count), [1, 1, 0], "repeat 1 after the head moved away, repeat 2 on the same head");
  const noHead = causeOf(causesOf([github("opened", "2026-09-29T07:00:00Z", { pr: 22 }), github("head_moved", "2026-09-29T08:10:00Z", { pr: 22, headSha: "ffffffff00112233" }),
    github("reviewed", "2026-09-29T08:30:00Z", { pr: 22 }), ...headWakes("worker-22", bare, "pr-review-blocked")]), "pr-review-blocked");
  assert.deepEqual(Object.values(noHead.split).map((share) => share.count), [0, 2, 0], "a key with no head is not changed by a head moving, nor by a review");
  assertAddsUp(own);
  assertAddsUp(noHead);
});

const splitOfKey = (session: string, pr: number, causeKey: string) => causeOf(causesOf([...movedOnPull(pr), ...checksWakes(session, causeKey)]), "pr-checks-failing");
test("SPLIT: a key whose head is followed by /conflicting or /refail-<n> reads that head as the plain key does; a suffixed key with no head reads none", () => {
  const conflicting = splitOfKey("worker-23", 23, "worker-23/pr-checks-failing/pr-23/abcdef12/conflicting");
  const refail = splitOfKey("worker-24", 24, "worker-24/pr-checks-failing/pr-24/abcdef12/refail-1");
  const noHead = splitOfKey("worker-27", 27, "worker-27/pr-checks-failing/pr-27/conflicting");
  assert.deepEqual(Object.values(conflicting.split).map((share) => share.count), [1, 1, 0], "/conflicting: repeat 1 after the head moved away, repeat 2 on the same head");
  assert.deepEqual(Object.values(refail.split).map((share) => share.count), [1, 1, 0], "/refail-<n>: repeat 1 after the head moved away, repeat 2 on the same head");
  assert.deepEqual(Object.values(noHead.split).map((share) => share.count), [0, 2, 0], "a suffix with no head before it is not changed by a head moving");
  assertAddsUp(conflicting);
  assertAddsUp(refail);
  assertAddsUp(noHead);
});

test("SPLIT: a label going on or off the row is a change, and the class's split adds up to the class (its total unchanged by the split)", () => {
  const key = "worker-14/answer-owed/row-14";
  const events = [...SPLIT_ROW, github("filed", "2026-09-29T07:00:00Z", { row: 14 }), github("unlabeled", "2026-09-29T08:30:00Z", { row: 14, name: "answer:worker-14" }),
    wake({ id: "wake:l:1", when: "2026-09-29T08:00:00Z", session: "worker-14", causeKey: key, extra: { cause: "answer-owed" } }), wake({ id: "wake:l:2", when: "2026-09-29T09:00:00Z", session: "worker-14", causeKey: key, extra: { cause: "answer-owed" } }),
    turn({ row: null, when: "2026-09-29T09:05:00Z", session: "worker-14", cost: 2, wakeId: "wake:l:2" })];
  const entry = causesOf(events);
  assert.deepEqual(causeOf(entry, "answer-owed").split.afterChange.count, 1);
  for (const own of entry.causes) assertAddsUp(own);
  const split: Split = present(entry.split);
  assert.equal(Object.values(split).reduce((sum, share) => sum + share.count, 0), entry.count, "the class's three parts are its repeats");
  assertNear(Object.values(split).reduce((sum, share) => sum + (typeof share.dollars === "number" ? share.dollars : NaN), 0), entry.dollars);
  assertNear(entry.dollars, 10);
});

test("SPLIT: a breakdown that does not add up is RED (the positive control the check names)", () => {
  const own = causeOf(causesOf(SPLIT_ROW), "ready-row-unclaimed");
  assertAddsUp(own);
  assert.throws(() => assertAddsUp({ ...own, split: { ...own.split, unexplained: { ...own.split.unexplained, count: 1 } } }), /must be the cause's repeats/);
  assert.throws(() => assertAddsUp({ ...own, split: { ...own.split, unchanged: { ...own.split.unchanged, dollars: 4 } } }));
});

test("SPLIT: the table prints a column for each part and a closing row for the class", () => {
  const lines = renderAggregate(report({ events: SPLIT_ROW })).split("\n");
  const head = lines.findIndex((line) => line.includes("by gate cause"));
  assert.match(lines[head], /after a change\s+unchanged\s+unexplained\s+dollars$/);
  assert.match(lines[head + 1], /ready-row-unclaimed\s+2\s+1\s+1\.0h\s+1 \$3\.0+\s+1 \$5\.0+\s+0 \$0\.0+\s+\$8\.0+$/);
  assert.match(lines[head + 2], /all causes\s+2\s+1 \$3\.0+\s+1 \$5\.0+\s+0 \$0\.0+\s+\$8\.0+$/);
});
