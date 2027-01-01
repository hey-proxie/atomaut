/** One ticket from the queue to its closure: planned, worked, its pull request's check red, revised in a round, merged and completed. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../lib/present.ts";
import { KEYS, runScenario, SCENARIOS } from "../ticket-mode/fault-injection/scenarios.ts";
import type { RunVerdict } from "../ticket-mode/fault-injection/stuck-runs.types.ts";

/** The steps of a ticket's journey, as its run log names them. */
const STEPS = ["queued", "started", "planned", "started", "pr-opened", "round", "started", "merged"];

test("a ticket goes from the queue through its plan, a pull request, feedback and a revision to its merge and closure", async () => {
  const { runs, violations, journal } = await runScenario(present(SCENARIOS.find(({ name }) => name === "queue-to-closure"), "the queue-to-closure scenario"));
  assert.deepEqual(violations, []);
  assert.deepEqual(runs.map(({ key }) => key), [...KEYS]);
  for (const run of runs) assertJourney(run, journal);
});

/** The run of `key` went through every step, was planned on the planning model, was told of its red check and reads completed (`status`, from its `log`); `journal` is what the board said while it ran. */
function assertJourney({ key, status, log }: RunVerdict, journal: readonly string[]): void {
  assert.equal(status, "completed", key);
  assert.deepEqual(log.map(({ kind }) => kind).filter((kind) => STEPS.includes(kind)), STEPS, key);
  assert.deepEqual(log.filter((event) => event.kind === "started").map((event) => `${event.model}/${event.effort}`), ["opus/max", "sonnet/high", "sonnet/high"], `${key}: the planner on the planning model and effort, then the worker and its round`);
  assert.deepEqual(log.filter((event) => event.kind === "round").map((event) => event.reason?.startsWith("gate failed")), [true], `${key}: one round, for the red check`);
  const rerun = journal.findIndex((line) => line.includes(`${key}: Reran gate`));
  const roundStart = journal.findLastIndex((line) => line.includes(`start: ${key} started`));
  assert.ok(rerun !== -1 && rerun < roundStart, `${key}: the check was rerun before a worker was asked`);
}
