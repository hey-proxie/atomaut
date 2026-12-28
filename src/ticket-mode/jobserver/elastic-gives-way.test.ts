/** HEY-523: how elastic leases split the cores between the runs of a person's tickets and of those the board queued itself */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { hostSample } from "../host-pressure/samples.test.support.ts";
import { asked, madeUpDesk } from "./desk.test.support.ts";
import type { MadeDesk } from "./desk.test.support.types.ts";
import type { Sharing } from "./elastic-gives-way.test.types.ts";
import type { Lease } from "./index.types.ts";

/** Processes 1 to 3 are each in a run of their own; process 9 is a person's shell. */
const UNITS = { 1: "agent-org-run-HEY_1", 2: "agent-org-run-HEY_2", 3: "agent-org-run-HEY_3" };
const SHELL = 9;

test("HEY-523: on a busy host a person's lease is one of as many sharers as people hold leases", () => {
  assert.equal(toldOnFullHost({ filled: [], others: [2, 3], state: "busy" }), 3);
});

test("HEY-523: on a busy host a filled lease is one of as many sharers as hold leases", () => {
  assert.equal(toldOnFullHost({ filled: [1], others: [2, 3], state: "busy" }), 3);
});

test("HEY-523: a filled lease gives back what is short, whoever took it", () => {
  assert.equal(toldOnFullHost({ filled: [1], others: [2, 3], state: "calm" }), 10);
});

test("HEY-523: a person's lease keeps its cores, and takes no more, when filled runs caused the shortfall", () => {
  assert.equal(toldOnFullHost({ filled: [2, 3], others: [2, 3], state: "calm" }), 12);
});

test("HEY-523: a shortfall smaller than what filled runs hold gives a person's lease no core", () => {
  const made = madeWith([2]);
  leaseOf(made, { pid: 2, name: "filled", jobs: 4 });
  const { pid, name, at, jobs, elastic } = leaseOf(made, { pid: 1, name: "check", jobs: 16, elastic: true });
  leaseOf(made, { pid: 3, name: "beside", jobs: 1 });
  made.desk.sweep();
  made.world.now += 600_000;
  made.desk.sweep();
  const answer = made.desk.share({ pid, name, at, startedJobs: present(elastic, "the elastic part of the given lease").startedJobs, perJobBytes: present(elastic, "the elastic part of the given lease").perJobBytes, running: 1 });
  assert.ok(answer.ok, JSON.stringify(answer));
  assert.equal(answer.jobs, jobs);
});

test("HEY-523: the list of small leases says a person's could hold what a filled one would give back", () => {
  const made = madeWith([2]);
  const blocker = leaseOf(made, { pid: SHELL, name: "blocker", jobs: 10 });
  leaseOf(made, { pid: 1, name: "person", jobs: 12, elastic: true });
  leaseOf(made, { pid: 2, name: "filled", jobs: 12, elastic: true });
  made.desk.release(blocker.id);
  made.desk.sweep();
  made.world.now += 3_600_000;
  made.desk.sweep();
  assert.equal(made.desk.small().find(({ name }) => name === "person")?.couldHold, 11);
});

/** What the elastic lease of process 1, which took every free core, is told once each of the processes `others` holds one job, where those of `filled` are filled and the host is in `state`. */
function toldOnFullHost({ filled, others, state }: Sharing): number {
  const made = madeWith(filled);
  const { pid, name, at, elastic } = leaseOf(made, { pid: 1, name: "check", jobs: 16, elastic: true });
  for (const other of others) leaseOf(made, { pid: other, name: "beside", jobs: 1 });
  Object.assign(made.world, { state: { state, why: "load", quiet: 0 } });
  const answer = made.desk.share({ pid, name, at, startedJobs: present(elastic, "the elastic part of the given lease").startedJobs, perJobBytes: present(elastic, "the elastic part of the given lease").perJobBytes, running: 1 });
  assert.ok(answer.ok, JSON.stringify(answer));
  return answer.jobs;
}

/** A calm host of 16 cores and 2 runs, where the runs of the processes `filled` are filled. */
function madeWith(filled: readonly number[]): MadeDesk {
  const made = madeUpDesk();
  Object.assign(made.world, { units: UNITS, filled: filled.map((pid) => UNITS[pid as keyof typeof UNITS]), sample: hostSample({ cores: 16 }) });
  return made;
}

/** The lease the desk of `made` gives at once to `ask`. */
function leaseOf(made: MadeDesk, ask: Parameters<typeof asked>[1]): Lease {
  const answer = asked(made.desk, ask).answers.at(-1);
  assert.ok(answer?.ok, JSON.stringify(answer));
  return answer.lease;
}
