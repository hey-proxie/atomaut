/**
 * The baseline of the merge queue (HEY-643), checked against totals worked out by hand.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { BranchCiRun } from "../plugins/contracts/code-host.ts";
import type { MergedPull, MergedPullRemoval } from "../plugins/contracts/code-host-merged-pulls.types.ts";
import type { DayCache } from "../ticket-mode/retro-figures/day-cache.types.ts";
import { baselinesOf, spreadOf } from "./measure.ts";
import { textOf } from "./measure-text.ts";

const REPOSITORY = "o/one";
const at = (minute: number): string => new Date(Date.UTC(2026, 11, 20, 10, minute)).toISOString();
const removal = (minute: number, reason: string): MergedPullRemoval => ({ at: at(minute), reason, by: null, groupCommit: null });

/** Pull request `number`, last approved at the minute `approved` (null for never) and merged at the minute `merged`, with its `removals`. */
function pull(number: number, [approved, merged]: readonly [number | null, number], removals: MergedPullRemoval[] = []): MergedPull {
  const approvedAt = approved === null ? null : at(approved);
  return { url: `https://github.com/${REPOSITORY}/pull/${number}`, repository: REPOSITORY, number, openedAt: at(0), mergedAt: at(merged), firstReviewAt: approvedAt, approvedAt, removals };
}

/** The run `id`, of one Linux job that took `minutes`, in `status`. */
function run(id: number, minutes: number, status: BranchCiRun["status"] = "completed"): BranchCiRun {
  return { id, headSha: `head${id}`, createdAt: at(id), status, jobs: [{ labels: ["ubuntu-latest"], startedAt: at(0), completedAt: at(minutes) }] };
}

const DAYS: DayCache = {
  "2026-12-21": { [REPOSITORY]: [pull(3, [null, 9]), pull(4, [20, 30], [removal(5, "manual")])] },
  "2026-12-20": { [REPOSITORY]: [pull(1, [0, 6]), pull(2, [10, 40], [removal(14, "failed_checks")])], "o/two": [] },
};

test("delay runs from the last approval, to the first removal after it (the pull then entering again) or else the merge; an earlier removal ends nothing", () => {
  const [{ delay }] = baselinesOf(DAYS, {});
  assert.deepEqual({ days: delay.days, firstDay: delay.firstDay, lastDay: delay.lastDay, merged: delay.merged, unapproved: delay.unapproved }, { days: 2, firstDay: "2026-12-20", lastDay: "2026-12-21", merged: 4, unapproved: 1 });
  assert.deepEqual(delay.removals, { failed_checks: 1, manual: 1 });
  assert.deepEqual(delay.toFirstLeaving, { samples: 3, median: 6 * 60_000, p90: 10 * 60_000 });
  assert.deepEqual(delay.toMerged, { samples: 3, median: 10 * 60_000, p90: 30 * 60_000 });
});

test("a group's cost is every run on its branch; one not read or still running is counted and is in no figure", () => {
  const groups = [
    { branch: "a", runs: [run(1, 10), run(2, 5)] },
    { branch: "b", runs: [run(3, 21)] },
    { branch: "c", runs: null },
    { branch: "d", runs: [run(4, 99), run(5, 1, "in_progress")] },
  ];
  const [one, two] = baselinesOf(DAYS, { [REPOSITORY]: groups });
  assert.deepEqual(one.cost, { sampled: 2, unread: 1, unfinished: 1, since: at(1), runnerMinutes: { samples: 2, median: 18, p90: 21 }, totalMinutes: 36, weightedMinutes: 36 });
  assert.equal(two.cost, null, "a repository whose runs were not read has no cost, never a zero one");
});

test("the 90th percentile is the nearest rank, and no sample is no figure", () => {
  assert.deepEqual(spreadOf([10, 1, 9, 2, 8, 3, 7, 4, 6, 5]), { samples: 10, median: 5.5, p90: 9 });
  assert.deepEqual(spreadOf([]), { samples: 0, median: null, p90: null });
});

test("the text says what was not read and what has no sample", () => {
  const text = textOf(baselinesOf(DAYS, { [REPOSITORY]: [{ branch: "a", runs: [run(1, 10)] }, { branch: "c", runs: null }] })).join("\n");
  assert.match(text, /merged pull requests: 4, 1 with no approval/);
  assert.match(text, /removals from the queue: failed_checks 1, manual 1/);
  assert.match(text, /last approval to first leaving the queue: median 6\.0 min, p90 10\.0 min \(3 samples\)/);
  assert.match(text, /merge groups read: 1 since \S+; 1 not read, 0 still running/);
  assert.match(text, /o\/two\n(.*\n)*? {2}removals from the queue: none\n {2}last approval to first leaving the queue: no sample\n {2}last approval to merged: no sample\n {2}merge group cost: not read/);
});

test("a removal at the moment of the approval ends the first entry", () => {
  const [{ delay }] = baselinesOf({ "2026-12-20": { [REPOSITORY]: [pull(1, [5, 9], [removal(5, "manual")])] } }, {});
  assert.equal(delay.toFirstLeaving.median, 0);
});

test("removal reasons are said in order, and groups with none finished have no first date", () => {
  const days: DayCache = { "2026-12-20": { [REPOSITORY]: [pull(1, [0, 9], [removal(1, "merge_conflict"), removal(2, "failed_checks"), removal(3, "manual")])] } };
  const baselines = baselinesOf(days, { [REPOSITORY]: [{ branch: "a", runs: null }] });
  assert.equal(baselines[0].cost?.since, null);
  assert.match(textOf(baselines).join("\n"), /removals from the queue: failed_checks 1, manual 1, merge_conflict 1\n(.*\n)*? {2}merge groups read: 0; 1 not read/);
});
