/** HEY-530: a merged step frees the ticket that waits for its branch. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { stackedOn, waitsOn } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { releasedNote } from "../../board-view/pull-status-and-notes/waits-text.ts";
import type { Entry, Queue } from "../queue-entries-and-outcomes.ts";
import { releaseMergedSteps } from "./queue-step-release.ts";
import type { HeldRun } from "./queue-step-release.types.ts";

const URL = "https://github.com/a11ign/screenreader-worker/pull/244";
const EARLIER = "https://github.com/a11ign/screenreader-worker/pull/200";

const EARLIER_STEPS = [{ step: 1, of: 4, prs: [EARLIER] }, { step: 2, of: 4, prs: [EARLIER] }];
const OPENED = [{ repo: "screenreader-worker", url: URL }];
const BOTH_MERGED: Record<string, string> = { [EARLIER]: "merged", [URL]: "merged" };

const step = (phase: string) => ({ ticket: { key: "A11-1046" }, phase, steps: EARLIER_STEPS, planSteps: 4, opened: OPENED });

function waiting({ pulls = BOTH_MERGED, ...more }: HeldRun = {}) {
  const blocker = { key: "A11-1046", state: "started", status: "In Progress", branch: "admin/a11-1046", head: "abc", pulls };
  return { ticket: { key: "A11-1049" }, phase: "queued", plannedRepo: "screenreader-worker", blockers: [blocker], ...more };
}

const queueOf = (...entries: object[]): Queue => ({ entries: entries as Entry[] }) as unknown as Queue;
const released = (run: object, held: object) => releaseMergedSteps(queueOf(run, held), 5).entries[1].brokenBlockers;

test("HEY-530: the merge of a running step releases the waiting ticket, which then starts on the default branch and says why", () => {
  const queue = queueOf(step("running"), waiting());
  const after = releaseMergedSteps(queue, 5).entries;
  const [run, freed] = after;
  assert.deepEqual(freed.brokenBlockers, [{ key: "A11-1046", reason: "step 3 of 4, whose branch it waited for, has merged", since: 5, by: "step" }]);
  assert.deepEqual([waitsOn(freed, after), stackedOn(freed, after)], [[], []]);
  assert.equal(releasedNote(freed), "Not waiting on A11-1046: step 3 of 4, whose branch it waited for, has merged");
  const queuedForNext = { ...run, phase: "queued" } as Entry;
  assert.deepEqual(waitsOn(freed, [queuedForNext, freed]), [], "still free once step 4 is queued");
});

test("HEY-530: no release while a pull request of the step is open, or for one closed with none merged", () => {
  const run = step("running");
  const holding: Record<string, string>[] = [{ [URL]: "open" }, { [URL]: "closed" }, { [EARLIER]: "merged" }];
  for (const pulls of holding) {
    assert.equal(released(run, waiting({ pulls })), undefined, JSON.stringify(pulls));
  }
});

test("HEY-530: no release for a plan that waits for the whole blocker, another repository, a stopped run, a queued blocker or a run on no step", () => {
  const run = step("running");
  for (const more of [{ waitMerged: ["A11-1046"] }, { plannedRepo: "agent-org" }, { stoppedForBlocker: { at: 1, keys: ["A11-1046"] } }]) {
    assert.equal(released(run, waiting(more)), undefined, JSON.stringify(more));
  }
  assert.equal(released(step("queued"), waiting()), undefined);
  assert.equal(released({ ...run, steps: undefined, planSteps: undefined }, waiting()), undefined);
});

test("HEY-530: a release is recorded once, keeps the releases before it, and needs the blocker's run on the board", () => {
  const before = { key: "A11-7", reason: "a cycle", since: 1 };
  const once = releaseMergedSteps(queueOf(step("running"), waiting({ brokenBlockers: [before] })), 5);
  const twice = releaseMergedSteps(once, 9).entries[1].brokenBlockers;
  assert.deepEqual(twice?.map(({ key, since }) => [key, since]), [["A11-7", 1], ["A11-1046", 5]]);
  const alone = queueOf(waiting());
  assert.equal(releaseMergedSteps(alone, 5).entries[0].brokenBlockers, undefined);
});
