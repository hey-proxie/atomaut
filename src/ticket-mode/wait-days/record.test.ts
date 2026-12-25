// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- queues built with the board's own transitions
/** HEY-33: each day's queued waits are folded into a record that outlasts them. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { dayOf, DAYS_KEPT, emptyWaitDays, heldWaits, isBreach, recordDay, waitLength } from "./record.ts";
import type { WaitDays } from "./record.types.ts";
import { at, holderAndWaiter, MERGED_PULL, OPEN_PULL, REPO } from "./wait-days-fixture.ts";

const TWO_HOURS_FIVE = 125 * 60_000;
const ID = "A11-229>A11-232";
const waitOf = (record: WaitDays, date = "2026-12-16") => record.days[date]?.waits[ID];
const fold = (queue: ReturnType<typeof holderAndWaiter>, when: number, record = emptyWaitDays(when)) => recordDay(record, heldWaits(queue, when), when);

test("HEY-33: a wait on a holder whose merged pull request changes the file is recorded as merged, with its length and the pull request", () => {
  const record = fold(holderAndWaiter({ merged: true, since: at("13:25") }), at("15:30"));
  const wait = waitOf(record)!;
  assert.deepEqual({ key: wait.key, on: wait.on, kind: wait.kind, pull: wait.pull, merged: wait.merged }, { key: "A11-229", on: "A11-232", kind: "files", pull: MERGED_PULL, merged: true });
  assert.equal(waitLength(wait), TWO_HOURS_FIVE);
  assert.equal(isBreach(wait), true);
});

test("HEY-33: a wait on an open pull request's files is recorded as not merged, and is no breach", () => {
  const folded = fold(holderAndWaiter({ merged: false, since: at("13:25") }), at("15:30"));
  const wait = waitOf(folded)!;
  assert.deepEqual([wait.pull, wait.merged, waitLength(wait), isBreach(wait)], [MERGED_PULL, false, TWO_HOURS_FIVE, false]);
});

test("HEY-33: a pull request read merged stays merged in the day's record, on the same wait", () => {
  const since = at("13:25");
  const merged = fold(holderAndWaiter({ merged: true, since }), at("15:30"));
  const later = fold(holderAndWaiter({ merged: false, since }), at("15:31"), merged);
  assert.deepEqual([waitOf(later)!.merged, waitOf(later)!.seen], [true, at("15:31")]);
});

test("HEY-33: a wait that crosses midnight is written on both days, the second with its full length, and a day with no wait is still covered", () => {
  const queue = holderAndWaiter({ merged: false, since: at("22:00") });
  const first = fold(queue, at("23:58"));
  const second = fold(queue, at("00:03", 17), first);
  assert.equal(waitLength(waitOf(second)!), 118 * 60_000);
  assert.equal(waitLength(waitOf(second, "2026-12-17")!), 123 * 60_000);
  const none = replace(queue, "A11-229", ({ waitSince: _since, ...entry }) => ({ ...entry, phase: "finished" as const }));
  assert.deepEqual(fold(none, at("00:00", 18), second).days["2026-12-18"], { waits: {} });
});

test("HEY-33: the same waits in the same minute are the same record, so nothing is written", () => {
  const queue = holderAndWaiter({ merged: false, since: at("13:25") });
  const record = fold(queue, at("15:30"));
  assert.equal(fold(queue, at("15:30") + 59_000, record), record);
  assert.notEqual(fold(queue, at("15:31"), record), record);
});

test("HEY-33: a later, shorter wait on the same ticket does not replace the longer one of the day, and a longer one does", () => {
  const long = fold(holderAndWaiter({ merged: true, since: at("08:00") }), at("11:00"));
  const short = fold(holderAndWaiter({ merged: false, since: at("12:00") }), at("12:05"), long);
  assert.equal(short, long);
  const longer = fold(holderAndWaiter({ merged: false, since: at("12:00") }), at("18:00"), emptyWaitDays(at("12:00")));
  const next = fold(holderAndWaiter({ merged: false, since: at("19:00") }), at("19:05"), longer);
  assert.equal(waitOf(next)!.since, at("12:00"));
  const breached = fold(holderAndWaiter({ merged: true, since: at("19:00") }), at("23:00"), longer);
  assert.equal(waitOf(breached)!.since, at("19:00"), "a breach replaces a longer wait that is none");
});

test("HEY-33: days older than the ones kept are dropped", () => {
  const queue = holderAndWaiter({ merged: false, since: at("13:25") });
  const first = fold(queue, at("15:30"));
  const later = at("15:30") + DAYS_KEPT * 86_400_000;
  assert.ok(fold(queue, later, first).days["2026-12-16"]);
  assert.deepEqual(Object.keys(fold(queue, later + 86_400_000, first).days), [dayOf(later + 86_400_000)]);
});

test("HEY-33: a closed pull request holds nothing, so the wait names the open one that changes the file", () => {
  const queue = replace(holderAndWaiter({ merged: false, since: at("13:25") }), "A11-232", (entry) => ({
    ...entry, pullStates: { [MERGED_PULL]: "closed" as const }, pullFiles: { [MERGED_PULL]: ["package.json"], [OPEN_PULL]: ["package.json"] },
  }));
  const folded = fold(queue, at("15:30"));
  assert.equal(waitOf(folded)!.pull, OPEN_PULL);
});

test("HEY-33: a merged pull request is not what holds the run while the holder is at work, or another open one changes the file", () => {
  const merged = holderAndWaiter({ merged: true, since: at("13:25") });
  const atWork = replace(merged, "A11-232", (entry) => ({ ...entry, phase: "running" as const, paths: [`${REPO}:package.json`] }));
  const folded = fold(atWork, at("15:30"));
  assert.equal(waitOf(folded)!.merged, false);
  const alsoOpen = replace(merged, "A11-232", (entry) => ({ ...entry, pullFiles: { [MERGED_PULL]: ["package.json"], [OPEN_PULL]: ["package.json"] } }));
  const withOpen = fold(alsoOpen, at("15:30"));
  const pulled = waitOf(withOpen)!;
  assert.deepEqual([pulled.pull, pulled.merged], [OPEN_PULL, false]);
});
