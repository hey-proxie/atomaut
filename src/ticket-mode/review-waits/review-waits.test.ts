import assert from "node:assert/strict";
import { test } from "node:test";

import { countWait, declaredWait, movesSpent } from "./review-waits.ts";

const MIN = 60_000;
const UNTIL = Date.UTC(2026, 9, 27, 12, 0, 0);
const BLOCKED = "https://github.com/a11ign/toolchain/pull/60";
const OTHER = "https://github.com/a11ign/lab/pull/9";
const named = (waitingOn: string): string | undefined => declaredWait({ until: UNTIL, waitingOn }, [BLOCKED], 0)?.names;

test("HEY-495: a free-text wait whose subject is the review, the merge or the blocked pull request names nothing else", () => {
  const review = [
    "the review", "the re-review of #60", "waiting for a new review", "Waiting on another approval", "the reviewer's verdict", "approval", "the merge", "#60", "a11ign/toolchain#60 to merge",
    "a11ign/toolchain #60", BLOCKED, "PR #60", "waits for the next review",
    "a fresh review", "waiting for a second review", "the maintainer approval", "the code review of #60", "waiting to be re-reviewed", "waiting for this PR to merge", "the pull request to be approved",
    "toolchain#60 to merge", "toolchain #60", "PR a11ign/toolchain#60",
  ];
  for (const text of review) assert.equal(named(text), undefined, text);
});

test("HEY-495: a free-text wait on other work is named, whether or not it mentions the review", () => {
  for (const text of ["the side-by-side reading the review asked for", "two dev_loop.sh readings under Monitor", "#600 to land", "review-waits tests", "the run of the review's fixes", "the PR's slow suite", "a second dev_loop.sh reading", "code generation", "#61 to merge"]) assert.equal(named(text), text, text);
});

test("HEY-495: two blocked pull requests that name each other hold nothing off, and a wait on something else beside one does", () => {
  const onPulls = [{ kind: "pullRequest" as const, url: BLOCKED, until: "merged" as const }, { kind: "pullRequest" as const, url: OTHER, until: "reviewed" as const }];
  assert.equal(declaredWait({ until: UNTIL, waits: onPulls }, [BLOCKED, OTHER], 0), null);
  assert.equal(declaredWait({ until: UNTIL, waits: onPulls }, [BLOCKED], 0)?.names, `pullRequest ${BLOCKED}; pullRequest ${OTHER}`);
});

test("HEY-495: a wait is over five minutes after its until, or after the board woke the worker if that was sooner", () => {
  const note = { until: UNTIL, waitingOn: "a build" };
  assert.notEqual(declaredWait(note, [], UNTIL + 5 * MIN - 1), null);
  assert.equal(declaredWait(note, [], UNTIL + 5 * MIN), null);
  const woken = { ...note, woke: { at: UNTIL - 30 * MIN, why: "finished" as const } };
  assert.notEqual(declaredWait(woken, [], UNTIL - 25 * MIN - 1), null);
  assert.equal(declaredWait(woken, [], UNTIL - 25 * MIN), null);
});

test("HEY-495: a note with no until, or nothing named, holds nothing off", () => {
  assert.equal(declaredWait({ waitingOn: "a build" }, [], 0), null);
  assert.equal(declaredWait({ until: UNTIL }, [], 0), null);
  assert.equal(declaredWait({ until: UNTIL, waitingOn: "  " }, [], 0), null);
});

test("HEY-495: only a later until counts as a move, and the fourth is refused", () => {
  let { record } = countWait(undefined, { head: "a", until: 10 }, 1);
  assert.deepEqual(record, { head: "a", until: 10, moves: 0, since: 1 });
  for (const until of [10, 5]) assert.deepEqual(countWait(record, { head: "a", until }, 2), { allowed: true, record });
  for (const until of [20, 30, 40]) ({ record } = countWait(record, { head: "a", until }, 3));
  assert.deepEqual(record, { head: "a", until: 40, moves: 3, since: 1 });
  assert.deepEqual(countWait(record, { head: "a", until: 50 }, 4), { allowed: false, record });
  assert.deepEqual(countWait(record, { head: "b", until: 50 }, 4).record, { head: "b", until: 50, moves: 0, since: 4 });
});

test("HEY-495: the limit's words name the wait and its end", () => {
  assert.equal(movesSpent({ names: "a build", until: UNTIL }), "; it has moved the end of its wait on 3 times for this review without a push or a reply, the most a run may, and now waits for a build until 12:00Z");
});
