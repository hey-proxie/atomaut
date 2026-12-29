import assert from "node:assert/strict";
import { test } from "node:test";

import { BOARD_SIGNAL_KINDS } from "../board-signals/store.ts";
import { macJob } from "./fixture.ts";
import { jobsWithMachine, triesAsked } from "./job-tries.ts";
import { unacquiredSignals } from "./signals.ts";
import type { UnacquiredRecord } from "./store.types.ts";

const REPOSITORY = "a11ign/announcement-emulator";
const PULL = `https://github.com/${REPOSITORY}/pull/7`;

const spent = (runId: number, over: Partial<UnacquiredRecord> = {}): UnacquiredRecord => ({
  repository: REPOSITORY, runId, pull: null, workflow: ".github/workflows/nightly.yml", head: "a", jobs: ["mac"], hidden: ["mac"], mac: true, tries: 8, view: { state: "spent", try: 8, at: 0 }, ...over,
});

test("HEY-556: a followed pull request's run has no item of its own here, and another's is named by its run", () => {
  const records = [spent(1, { pull: PULL })];
  assert.deepEqual(unacquiredSignals(records, (pull) => pull === PULL), []);
  assert.deepEqual(unacquiredSignals(records, () => false).map(({ kind, target }) => [kind, target]), [["needs-you", `unacquired:${REPOSITORY}#1`]]);
});

test("HEY-556: three misses kept of a workflow are one item that names the two newest, of a kind the board keeps", () => {
  const [item, ...rest] = unacquiredSignals([spent(3), spent(1), spent(2)], () => false);
  assert.equal(rest.length, 0);
  assert.deepEqual([1, 2, 3].map((runId) => item.reason.includes(`/runs/${runId}:`)), [false, true, true]);
  const [watched] = unacquiredSignals([spent(1)], () => false);
  assert.ok((BOARD_SIGNAL_KINDS as readonly string[]).includes(watched.kind));
});

test("HEY-556: a rerun asked for one job keeps the counts of the others", () => {
  const record = spent(1, { jobs: ["install"], jobTries: { bundle: 3, install: 1 } });
  assert.deepEqual(triesAsked(record), { jobTries: { bundle: 3, install: 2 }, tries: 2 });
});

test("HEY-556: a failed job of which the host says nothing about its machine has not shown that it got one", () => {
  assert.deepEqual(jobsWithMachine([macJob(REPOSITORY, { conclusion: "failure", notAcquired: undefined })]), []);
});
