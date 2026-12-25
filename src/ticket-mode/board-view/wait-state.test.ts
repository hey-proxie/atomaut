// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the queue in memory, and the script run on a fixture through a pipe
import { test } from "node:test";
import assert from "node:assert/strict";
import { waitStateProblems } from "./wait-state.ts";
import type { ViewEntry } from "./view-types-and-filters.ts";

const FILES = ["lab:middleware/runtime/main.py"];
const entry = (key: string, over: Record<string, unknown> = {}) => ({ ticket: { key }, phase: "queued", ...over }) as unknown as ViewEntry;
const parked = (key: string, waits: Record<string, unknown>[], over: Record<string, unknown> = {}) => entry(key, { phase: "running", working: { reason: "w", at: 1, waiting: true, waits }, ...over });

const DEADLOCK = [parked("A11-231", [{ kind: "ticket", key: "A11-229" }], { paths: FILES }), entry("A11-229", { paths: FILES })];
const HEALED = [entry("A11-231", { stoppedForBlocker: { at: 1, keys: ["A11-229"] }, paths: FILES }), entry("A11-229", { phase: "running", paths: FILES })];

test("A11-272: a run running and parked on a ticket wait, and the cycle it makes with the ticket held behind its files, are both reported", () => {
  assert.deepEqual(waitStateProblems(DEADLOCK), [
    "A11-231 is running and waits on ticket A11-229: the board should have queued it behind A11-229",
    "Wait cycle A11-229 → A11-231 → A11-229: A11-229 is held behind A11-231's files; A11-231's worker waits on A11-229.",
  ]);
});

test("A11-272: a healed board, a run parked on a fleet job, and a queued ticket held by a run that does not wait on it report nothing", () => {
  assert.deepEqual(waitStateProblems(HEALED), []);
  const onJob = [parked("A-1", [{ kind: "fleetJob" }], { paths: FILES }), entry("B-1", { paths: FILES })];
  assert.deepEqual(waitStateProblems(onJob), [], "by design: it holds its files against a ticket it does not wait for");
});

test("A11-272: a batch's shared run, which the board never releases, and a wait on a ticket the tracker already completed, which it wakes, are not problems", () => {
  const shared = [parked("A-1", [{ kind: "ticket", key: "B-1" }], { batch: "batch-1" }), entry("B-1")];
  assert.deepEqual(waitStateProblems(shared), []);
  const over = [parked("A-1", [{ kind: "ticket", key: "B-1" }]), entry("B-1", { phase: "finished", trackerState: "completed" })];
  assert.deepEqual(waitStateProblems(over), []);
  for (const trackerState of ["canceled", "duplicate"]) {
    const gone = [parked("A-1", [{ kind: "ticket", key: "B-1" }]), entry("B-1", { phase: "finished", trackerState })];
    assert.deepEqual(waitStateProblems(gone), [], `a wait on a ${trackerState} ticket is over too, and woken (A11-497)`);
  }
});
