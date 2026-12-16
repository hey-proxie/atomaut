// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the queue is made in memory
/** HEY-143: a live run's scope is named by its role, its repository and each label of its ticket */
import assert from "node:assert/strict";
import { test } from "node:test";
import { herdrName } from "../pool-herdr.ts";
import type { Entry, Queue, WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { runKeysOf } from "./run-keys.ts";

const ticket = (key: string, labels: string[]) => ({ key, description: "", projectSummary: "github.com/me/atomaut", labels: labels.map((name) => ({ name })) }) as unknown as Entry["ticket"];
const entry = (key: string, over: Partial<Entry> = {}, labels: string[] = ["Feature"]): Entry => ({ ticket: ticket(key, labels), ...over }) as Entry;

const QUEUE = {
  entries: [
    entry("HEY-1"),
    entry("HEY-2", { talk: true }),
    entry("HEY-3", { review: {} as Entry["review"] }),
    entry("HEY-4", { plan: {} as Entry["plan"] }),
    entry("HEY-5", { batch: "batch-7" }),
    entry("HEY-6", {}, []),
    entry("HEY-7", {}, ["Feature", "Bug"]),
  ],
  writers: [{ id: "w1" } as WriterRun, { id: "w2", mode: "verify" } as unknown as WriterRun],
  publish: { id: "p1" },
} as unknown as Queue;

const keys = (unit: string): string[] => runKeysOf({ queue: QUEUE, clones: ["atomaut"], plans: true }, unit);
const keysWithNoPlanner = (unit: string): string[] => runKeysOf({ queue: QUEUE, clones: ["atomaut"], plans: false }, unit);

test("HEY-143: the role is what the board starts, and the kind is the repository with each label", () => {
  assert.deepEqual(keys("agent-org-run-HEY_1"), ["run:worker:atomaut/Feature"]);
  assert.deepEqual(keys("agent-org-run-HEY_2"), ["run:talk:atomaut/Feature"]);
  assert.deepEqual(keys("agent-org-run-HEY_3"), ["run:round:atomaut/Feature"]);
  assert.deepEqual(keys("agent-org-run-HEY_4"), ["run:plan:atomaut/Feature"]);
  assert.deepEqual(keysWithNoPlanner("agent-org-run-HEY_4"), ["run:worker:atomaut/Feature"]);
  assert.deepEqual(keys("agent-org-run-batch_7"), ["run:worker:atomaut/Feature"]);
  assert.deepEqual(keys("agent-org-run-HEY_6"), ["run:worker:atomaut"]);
  assert.deepEqual(keys("agent-org-run-HEY_7"), ["run:worker:atomaut/Feature", "run:worker:atomaut/Bug"]);
});

test("HEY-143: a run with no ticket is keyed by its role alone, and a unit the queue names no run for by none", () => {
  const paneUnit = (id: string): string => runUnitName(herdrName(id));
  assert.deepEqual(keys(paneUnit("writer-w1")), ["run:writer"]);
  assert.deepEqual(keys(paneUnit("writer-w2")), ["run:verifier"]);
  assert.deepEqual(keys(paneUnit("publish-p1")), ["run:publish"]);
  assert.deepEqual(keys("agent-org-run-HEY_99"), []);
});

test("HEY-143: a reviewer's unit is keyed by what the pool started it as, which the queue does not name", () => {
  const reviewers = new Map([["agent-org-run-reviewer_atomaut_7", ["run:reviewer:atomaut/Feature"]]]);
  assert.deepEqual(runKeysOf({ queue: QUEUE, clones: ["atomaut"], plans: true, reviewers }, "agent-org-run-reviewer_atomaut_7"), ["run:reviewer:atomaut/Feature"]);
  assert.deepEqual(keys("agent-org-run-reviewer_atomaut_7"), []);
});
